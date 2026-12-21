//! Local authenticated encryption for persisted [`SessionMap`] files (`.piiwash.enc`).
//!
//! Cryptographic design:
//! - **KDF:** Argon2id (`m_cost = 64 MiB`, `t_cost = 3`, `p_cost = 1` by default) with a
//!   fresh 128-bit random salt per encryption.
//! - **AEAD cipher:** XChaCha20-Poly1305 with a fresh 192-bit random nonce per encryption.
//! - **Associated Authenticated Data (AAD):** Binds format version, algorithm identifiers,
//!   KDF parameters, and salt to the Poly1305 tag so header tampering is rejected.
//! - **Memory hygiene:** Derived keys and plaintext JSON buffers are wrapped in
//!   [`Zeroizing`] so sensitive bytes are wiped on drop, even on error paths.

use argon2::{Algorithm, Argon2, Params, Version};
use base64::Engine as _;
use base64::engine::general_purpose::STANDARD as BASE64_STD;
use chacha20poly1305::aead::{Aead, KeyInit, Payload};
use chacha20poly1305::{XChaCha20Poly1305, XNonce};
use serde::{Deserialize, Serialize};
use zeroize::{Zeroize, Zeroizing};

use crate::error::{PiiWashError, Result};
use crate::session::{SessionMap, SessionMapPayload};

/// Format identifier for encrypted session envelopes.
pub const ENVELOPE_FORMAT_V1: &str = "piiwash-session-v1";
const KDF_ALGORITHM: &str = "argon2id";
const CIPHER_ALGORITHM: &str = "xchacha20poly1305";

const SALT_LEN: usize = 16;
const NONCE_LEN: usize = 24;
const KEY_LEN: usize = 32;
const POLY1305_TAG_LEN: usize = 16;

/// Maximum accepted JSON size for an encrypted session envelope (16 MiB).
pub const MAX_ENCRYPTED_ENVELOPE_BYTES: usize = 16 * 1024 * 1024;

// Resource safety bounds enforced during decryption to prevent memory/CPU DoS from untrusted files.
const MIN_M_COST_KIB: u32 = 1_024; // 1 MiB
const MAX_M_COST_KIB: u32 = 262_144; // 256 MiB
const MIN_T_COST: u32 = 1;
const MAX_T_COST: u32 = 10;
const MIN_P_COST: u32 = 1;
const MAX_P_COST: u32 = 8;

/// Argon2id cost parameters controlling key derivation strength.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct KdfParams {
    /// Memory cost in KiB (default: `65536` = 64 MiB).
    pub m_cost_kib: u32,
    /// Number of iterations / time cost (default: `3`).
    pub t_cost: u32,
    /// Degree of parallelism (default: `1` for consistent CLI and WASM execution).
    pub p_cost: u32,
}

impl KdfParams {
    /// OWASP-aligned interactive profile suitable for both native CLI and WebAssembly workers.
    #[must_use]
    pub const fn interactive() -> Self {
        Self {
            m_cost_kib: 65_536,
            t_cost: 3,
            p_cost: 1,
        }
    }

    fn validate(self) -> Result<()> {
        if !(MIN_M_COST_KIB..=MAX_M_COST_KIB).contains(&self.m_cost_kib)
            || !(MIN_T_COST..=MAX_T_COST).contains(&self.t_cost)
            || !(MIN_P_COST..=MAX_P_COST).contains(&self.p_cost)
        {
            return Err(PiiWashError::InvalidEncryptedEnvelope {
                reason: "KDF parameters outside allowed safety bounds".to_owned(),
            });
        }
        Ok(())
    }
}

impl Default for KdfParams {
    fn default() -> Self {
        Self::interactive()
    }
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct KdfHeader {
    algorithm: String,
    m_cost_kib: u32,
    t_cost: u32,
    p_cost: u32,
    salt_b64: String,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct CipherHeader {
    algorithm: String,
    nonce_b64: String,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct EncryptedEnvelope {
    format: String,
    kdf: KdfHeader,
    cipher: CipherHeader,
    ciphertext_b64: String,
}

struct ZeroizingBlocks(Vec<argon2::Block>);

impl Drop for ZeroizingBlocks {
    fn drop(&mut self) {
        for block in &mut self.0 {
            block.zeroize();
        }
    }
}

fn fill_random(dest: &mut [u8]) -> Result<()> {
    getrandom::getrandom(dest).map_err(|_| PiiWashError::CryptoRngFailed)
}

fn derive_key(
    passphrase: &str,
    salt: &[u8; SALT_LEN],
    params: KdfParams,
) -> Result<Zeroizing<[u8; KEY_LEN]>> {
    params.validate()?;

    let argon_params = Params::new(
        params.m_cost_kib,
        params.t_cost,
        params.p_cost,
        Some(KEY_LEN),
    )
    .map_err(|_| PiiWashError::InvalidEncryptedEnvelope {
        reason: "invalid Argon2id parameter combination".to_owned(),
    })?;
    let block_count = argon_params.block_count();
    let argon2 = Argon2::new(Algorithm::Argon2id, Version::V0x13, argon_params);

    let mut key = Zeroizing::new([0u8; KEY_LEN]);
    let mut blocks = ZeroizingBlocks(vec![argon2::Block::default(); block_count]);
    argon2
        .hash_password_into_with_memory(passphrase.as_bytes(), salt, key.as_mut(), &mut blocks.0)
        .map_err(|_| PiiWashError::EncryptionFailed)?;

    Ok(key)
}

fn build_aad(kdf: &KdfHeader, cipher_alg: &str) -> Vec<u8> {
    format!(
        "{ENVELOPE_FORMAT_V1}|{}|{}|{}|{}|{}|{cipher_alg}",
        kdf.algorithm, kdf.m_cost_kib, kdf.t_cost, kdf.p_cost, kdf.salt_b64
    )
    .into_bytes()
}

/// Encrypts `session` into a portable, authenticated JSON envelope string using
/// default interactive Argon2id parameters (`64 MiB`, `t=3`, `p=1`).
///
/// # Errors
/// Returns [`PiiWashError::EmptyPassphrase`] if `passphrase` is empty, or a
/// sanitized crypto/serialization error on failure.
pub fn encrypt_session(session: &SessionMap, passphrase: &str) -> Result<String> {
    encrypt_session_with_params(session, passphrase, KdfParams::interactive())
}

/// Encrypts `session` with explicit [`KdfParams`] (validated against safety bounds).
///
/// # Errors
/// Returns an error if `passphrase` is empty, KDF parameters are out of bounds,
/// or CSPRNG/encryption fails.
pub fn encrypt_session_with_params(
    session: &SessionMap,
    passphrase: &str,
    kdf_params: KdfParams,
) -> Result<String> {
    if passphrase.is_empty() {
        return Err(PiiWashError::EmptyPassphrase);
    }
    kdf_params.validate()?;

    let mut salt = [0u8; SALT_LEN];
    fill_random(&mut salt)?;
    let mut nonce_bytes = [0u8; NONCE_LEN];
    fill_random(&mut nonce_bytes)?;

    let key = derive_key(passphrase, &salt, kdf_params)?;
    let cipher = XChaCha20Poly1305::new(key.as_ref().into());

    let kdf_header = KdfHeader {
        algorithm: KDF_ALGORITHM.to_owned(),
        m_cost_kib: kdf_params.m_cost_kib,
        t_cost: kdf_params.t_cost,
        p_cost: kdf_params.p_cost,
        salt_b64: BASE64_STD.encode(salt),
    };
    let aad = build_aad(&kdf_header, CIPHER_ALGORITHM);

    let payload_ref = session.to_payload_ref();
    let plaintext = Zeroizing::new(
        serde_json::to_vec(&payload_ref).map_err(|_| PiiWashError::SerializationFailed)?,
    );

    let ciphertext = cipher
        .encrypt(
            XNonce::from_slice(&nonce_bytes),
            Payload {
                msg: plaintext.as_slice(),
                aad: &aad,
            },
        )
        .map_err(|_| PiiWashError::EncryptionFailed)?;

    let envelope = EncryptedEnvelope {
        format: ENVELOPE_FORMAT_V1.to_owned(),
        kdf: kdf_header,
        cipher: CipherHeader {
            algorithm: CIPHER_ALGORITHM.to_owned(),
            nonce_b64: BASE64_STD.encode(nonce_bytes),
        },
        ciphertext_b64: BASE64_STD.encode(ciphertext),
    };

    serde_json::to_string_pretty(&envelope).map_err(|_| PiiWashError::SerializationFailed)
}

/// Decrypts and authenticates an encrypted session envelope string back into a [`SessionMap`].
///
/// # Errors
/// Returns:
/// - [`PiiWashError::EmptyPassphrase`] if `passphrase` is empty.
/// - [`PiiWashError::InvalidEncryptedEnvelope`] if the envelope JSON, format,
///   algorithms, base64 fields, or KDF parameters are invalid/unsafe.
/// - [`PiiWashError::DecryptionFailed`] if the passphrase is incorrect or any
///   authenticated byte (header, salt, nonce, or ciphertext) was tampered with.
pub fn decrypt_session(envelope_json: &str, passphrase: &str) -> Result<SessionMap> {
    if passphrase.is_empty() {
        return Err(PiiWashError::EmptyPassphrase);
    }
    if envelope_json.len() > MAX_ENCRYPTED_ENVELOPE_BYTES {
        return Err(PiiWashError::InvalidEncryptedEnvelope {
            reason: "encrypted envelope exceeds maximum allowed size".to_owned(),
        });
    }

    let envelope: EncryptedEnvelope = serde_json::from_str(envelope_json).map_err(|_| {
        PiiWashError::InvalidEncryptedEnvelope {
            reason: "malformed encrypted envelope JSON".to_owned(),
        }
    })?;

    if envelope.format != ENVELOPE_FORMAT_V1 {
        return Err(PiiWashError::InvalidEncryptedEnvelope {
            reason: "unsupported encrypted envelope format".to_owned(),
        });
    }
    if envelope.kdf.algorithm != KDF_ALGORITHM {
        return Err(PiiWashError::InvalidEncryptedEnvelope {
            reason: "unsupported KDF algorithm".to_owned(),
        });
    }
    if envelope.cipher.algorithm != CIPHER_ALGORITHM {
        return Err(PiiWashError::InvalidEncryptedEnvelope {
            reason: "unsupported cipher algorithm".to_owned(),
        });
    }

    let salt_vec = BASE64_STD.decode(&envelope.kdf.salt_b64).map_err(|_| {
        PiiWashError::InvalidEncryptedEnvelope {
            reason: "invalid base64 salt".to_owned(),
        }
    })?;
    let salt: [u8; SALT_LEN] =
        salt_vec
            .try_into()
            .map_err(|_| PiiWashError::InvalidEncryptedEnvelope {
                reason: "unexpected salt length".to_owned(),
            })?;

    let nonce_vec = BASE64_STD.decode(&envelope.cipher.nonce_b64).map_err(|_| {
        PiiWashError::InvalidEncryptedEnvelope {
            reason: "invalid base64 nonce".to_owned(),
        }
    })?;
    let nonce: [u8; NONCE_LEN] =
        nonce_vec
            .try_into()
            .map_err(|_| PiiWashError::InvalidEncryptedEnvelope {
                reason: "unexpected nonce length".to_owned(),
            })?;

    let kdf_params = KdfParams {
        m_cost_kib: envelope.kdf.m_cost_kib,
        t_cost: envelope.kdf.t_cost,
        p_cost: envelope.kdf.p_cost,
    };
    kdf_params.validate()?;

    let ciphertext = BASE64_STD.decode(&envelope.ciphertext_b64).map_err(|_| {
        PiiWashError::InvalidEncryptedEnvelope {
            reason: "invalid base64 ciphertext".to_owned(),
        }
    })?;
    if ciphertext.len() < POLY1305_TAG_LEN {
        return Err(PiiWashError::InvalidEncryptedEnvelope {
            reason: "ciphertext shorter than authentication tag".to_owned(),
        });
    }

    let key = derive_key(passphrase, &salt, kdf_params)?;
    let cipher = XChaCha20Poly1305::new(key.as_ref().into());
    let aad = build_aad(&envelope.kdf, &envelope.cipher.algorithm);

    let plaintext = Zeroizing::new(
        cipher
            .decrypt(
                XNonce::from_slice(&nonce),
                Payload {
                    msg: &ciphertext,
                    aad: &aad,
                },
            )
            .map_err(|_| PiiWashError::DecryptionFailed)?,
    );

    let payload: SessionMapPayload =
        serde_json::from_slice(&plaintext).map_err(|_| PiiWashError::DecryptionFailed)?;

    SessionMap::from_payload(payload)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::types::EntityType;

    const FAST_TEST_KDF: KdfParams = KdfParams {
        m_cost_kib: 4_096,
        t_cost: 1,
        p_cost: 1,
    };

    fn sample_session() -> SessionMap {
        let mut s = SessionMap::new();
        s.assign_token(&EntityType::Email, "ana.torres@example.com", "");
        s.assign_token(&EntityType::DocumentId, "1000000123", "");
        s
    }

    #[test]
    fn default_interactive_encrypt_and_decrypt_roundtrip() {
        let session = sample_session();
        let Ok(encrypted) = encrypt_session(&session, "correct-horse-battery-staple") else {
            panic!("encryption with interactive KDF should succeed");
        };

        // Ciphertext envelope must NEVER contain plaintext PII.
        assert!(!encrypted.contains("ana.torres@example.com"));
        assert!(!encrypted.contains("1000000123"));
        assert!(encrypted.contains(ENVELOPE_FORMAT_V1));

        let Ok(restored) = decrypt_session(&encrypted, "correct-horse-battery-staple") else {
            panic!("decryption with matching passphrase should succeed");
        };
        assert_eq!(
            restored.lookup("[CORREO_1]"),
            Some("ana.torres@example.com")
        );
        assert_eq!(restored.lookup("[DOCUMENTO_1]"), Some("1000000123"));
    }

    #[test]
    fn wrong_passphrase_fails_with_sanitized_error() {
        let session = sample_session();
        let Ok(encrypted) = encrypt_session_with_params(&session, "right-pass", FAST_TEST_KDF)
        else {
            panic!("encryption should succeed");
        };

        let res = decrypt_session(&encrypted, "wrong-pass");
        assert!(matches!(res, Err(PiiWashError::DecryptionFailed)));
    }

    #[test]
    fn tampered_ciphertext_and_tampered_aad_are_rejected() {
        let session = sample_session();
        let Ok(encrypted) = encrypt_session_with_params(&session, "secret-pass", FAST_TEST_KDF)
        else {
            panic!("encryption should succeed");
        };

        // Tamper 1 bit in ciphertext.
        let Ok(mut env) = serde_json::from_str::<EncryptedEnvelope>(&encrypted) else {
            panic!("envelope JSON should parse");
        };
        let Ok(mut ct) = BASE64_STD.decode(&env.ciphertext_b64) else {
            panic!("ciphertext should be valid base64");
        };
        ct[0] ^= 0x01;
        env.ciphertext_b64 = BASE64_STD.encode(ct);
        let Ok(tampered_ct) = serde_json::to_string(&env) else {
            panic!("envelope should serialize");
        };
        assert!(matches!(
            decrypt_session(&tampered_ct, "secret-pass"),
            Err(PiiWashError::DecryptionFailed)
        ));

        // Tamper KDF t_cost header (protected by AAD).
        let Ok(mut env2) = serde_json::from_str::<EncryptedEnvelope>(&encrypted) else {
            panic!("envelope JSON should parse");
        };
        env2.kdf.t_cost = 2;
        let Ok(tampered_aad) = serde_json::to_string(&env2) else {
            panic!("envelope should serialize");
        };
        assert!(matches!(
            decrypt_session(&tampered_aad, "secret-pass"),
            Err(PiiWashError::DecryptionFailed)
        ));
    }

    #[test]
    fn rejects_empty_passphrase_and_excessive_kdf_memory() {
        let session = sample_session();
        assert!(matches!(
            encrypt_session_with_params(&session, "", FAST_TEST_KDF),
            Err(PiiWashError::EmptyPassphrase)
        ));
        assert!(matches!(
            decrypt_session("{}", ""),
            Err(PiiWashError::EmptyPassphrase)
        ));

        let dos_envelope = r#"{
            "format": "piiwash-session-v1",
            "kdf": {
                "algorithm": "argon2id",
                "m_cost_kib": 999999999,
                "t_cost": 3,
                "p_cost": 1,
                "salt_b64": "AAAAAAAAAAAAAAAAAAAAAA=="
            },
            "cipher": {
                "algorithm": "xchacha20poly1305",
                "nonce_b64": "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"
            },
            "ciphertext_b64": "AAAA"
        }"#;
        assert!(matches!(
            decrypt_session(dos_envelope, "pass"),
            Err(PiiWashError::InvalidEncryptedEnvelope { .. })
        ));
    }

    #[test]
    fn encrypting_same_session_twice_produces_distinct_ciphertexts() {
        let session = sample_session();
        let Ok(enc1) = encrypt_session_with_params(&session, "same-pass", FAST_TEST_KDF) else {
            panic!("enc1 should succeed");
        };
        let Ok(enc2) = encrypt_session_with_params(&session, "same-pass", FAST_TEST_KDF) else {
            panic!("enc2 should succeed");
        };
        assert_ne!(enc1, enc2);
    }
}

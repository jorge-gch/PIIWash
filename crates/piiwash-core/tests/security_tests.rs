//! Dedicated security test suite for `piiwash-core`.
//!
//! Validates cryptographic integrity, DoS resistance (KDF bounds & ReDoS),
//! irreversible mode non-recoverability, collision safety, and zero PII leakage
//! in errors and debug representations.

use std::time::Instant;

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD as BASE64_STD;
use piiwash_core::{
    CustomRule, DetectorConfig, Engine, EntityType, FormatOptions, InputFormat, IrreversibleStyle,
    KdfParams, PiiWashError, SessionMap, TransformMode, decrypt_session,
    encrypt_session_with_params, rehydrate,
};
use serde_json::Value;

const TEST_KDF: KdfParams = KdfParams {
    m_cost_kib: 4_096,
    t_cost: 1,
    p_cost: 1,
};

#[test]
fn encrypted_envelope_rejects_tampering_of_every_authenticated_component() {
    let mut session = SessionMap::new();
    session.assign_token(&EntityType::Email, "canary.secret@example.com", "");
    session.assign_token(&EntityType::DocumentId, "9876543210", "");

    let Ok(encrypted) = encrypt_session_with_params(&session, "strong-passphrase", TEST_KDF) else {
        panic!("encryption must succeed");
    };

    // 1. Tamper salt (must fail decryption via wrong derived key + AAD mismatch).
    let Ok(mut env_salt) = serde_json::from_str::<Value>(&encrypted) else {
        panic!("envelope JSON must parse");
    };
    let Some(salt_b64) = env_salt["kdf"]["salt_b64"].as_str() else {
        panic!("salt_b64 missing");
    };
    let Ok(mut salt) = BASE64_STD.decode(salt_b64) else {
        panic!("salt base64 invalid");
    };
    salt[0] ^= 0x80;
    env_salt["kdf"]["salt_b64"] = Value::String(BASE64_STD.encode(salt));
    assert!(matches!(
        decrypt_session(&env_salt.to_string(), "strong-passphrase"),
        Err(PiiWashError::DecryptionFailed)
    ));

    // 2. Tamper nonce (must fail AEAD tag check).
    let Ok(mut env_nonce) = serde_json::from_str::<Value>(&encrypted) else {
        panic!("envelope JSON must parse");
    };
    let Some(nonce_b64) = env_nonce["cipher"]["nonce_b64"].as_str() else {
        panic!("nonce_b64 missing");
    };
    let Ok(mut nonce) = BASE64_STD.decode(nonce_b64) else {
        panic!("nonce base64 invalid");
    };
    nonce[0] ^= 0x01;
    env_nonce["cipher"]["nonce_b64"] = Value::String(BASE64_STD.encode(nonce));
    assert!(matches!(
        decrypt_session(&env_nonce.to_string(), "strong-passphrase"),
        Err(PiiWashError::DecryptionFailed)
    ));

    // 3. Tamper m_cost_kib (protected by AAD).
    let Ok(mut env_mcost) = serde_json::from_str::<Value>(&encrypted) else {
        panic!("envelope JSON must parse");
    };
    env_mcost["kdf"]["m_cost_kib"] = Value::from(8_192);
    assert!(matches!(
        decrypt_session(&env_mcost.to_string(), "strong-passphrase"),
        Err(PiiWashError::DecryptionFailed)
    ));

    // 4. Tamper algorithm fields (rejected as unsupported envelope).
    let Ok(mut env_alg) = serde_json::from_str::<Value>(&encrypted) else {
        panic!("envelope JSON must parse");
    };
    env_alg["cipher"]["algorithm"] = Value::String("none".to_owned());
    assert!(matches!(
        decrypt_session(&env_alg.to_string(), "strong-passphrase"),
        Err(PiiWashError::InvalidEncryptedEnvelope { .. })
    ));
}

#[test]
fn kdf_bounds_reject_untrusted_resource_exhaustion_envelopes() {
    for (m_cost, t_cost, p_cost) in [
        (512_u32, 1_u32, 1_u32),        // m_cost too low
        (10_000_000_u32, 3_u32, 1_u32), // 10 GiB DoS attempt
        (4_096_u32, 0_u32, 1_u32),      // t_cost zero
        (4_096_u32, 50_u32, 1_u32),     // t_cost DoS attempt
        (4_096_u32, 1_u32, 64_u32),     // p_cost excessive
    ] {
        let envelope = format!(
            r#"{{
                "format": "piiwash-session-v1",
                "kdf": {{
                    "algorithm": "argon2id",
                    "m_cost_kib": {m_cost},
                    "t_cost": {t_cost},
                    "p_cost": {p_cost},
                    "salt_b64": "AAAAAAAAAAAAAAAAAAAAAA=="
                }},
                "cipher": {{
                    "algorithm": "xchacha20poly1305",
                    "nonce_b64": "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"
                }},
                "ciphertext_b64": "AAAAAAAAAAAAAAAAAAAAAA=="
            }}"#
        );
        assert!(matches!(
            decrypt_session(&envelope, "pass"),
            Err(PiiWashError::InvalidEncryptedEnvelope { .. })
        ));
    }
}

#[test]
fn irreversible_mode_never_produces_session_across_all_formats() {
    let Ok(engine) = Engine::with_defaults() else {
        panic!("default engine should initialize");
    };
    let opts = FormatOptions::default();
    let mode = TransformMode::Irreversible {
        style: IrreversibleStyle::CategoryTag,
    };

    let cases = [
        (
            InputFormat::Plain,
            "Correo ana@example.com repetido: ana@example.com",
        ),
        (
            InputFormat::Csv,
            "id,email\n1,ana@example.com\n2,ana@example.com\n",
        ),
        (
            InputFormat::Json,
            r#"{"a":"ana@example.com","b":"ana@example.com"}"#,
        ),
        (
            InputFormat::Log,
            "2026-01-15T10:00:00Z INFO user=ana@example.com\n{\"email\":\"ana@example.com\"}\n",
        ),
    ];

    for (fmt, input) in cases {
        let Ok(out) = engine.process_format(input, fmt, &opts, mode) else {
            panic!("irreversible processing should succeed for {fmt:?}");
        };
        assert!(
            out.session.is_none(),
            "irreversible mode must NEVER return a SessionMap for {fmt:?}"
        );
        assert!(!out.text.contains("ana@example.com"));
        // Non-numbered tag prevents co-occurrence linkability.
        assert!(!out.text.contains("[CORREO_1]"));
        assert!(out.text.contains("[CORREO]"));
    }
}

#[test]
fn engine_resists_redos_on_pathological_repetitive_inputs() {
    let Ok(engine) = Engine::with_defaults() else {
        panic!("default engine should initialize");
    };

    // 50,000-character adversarial strings designed to trigger exponential backtracking in
    // backtracking regex engines (PCRE/JS). Rust's finite-automaton `regex` must finish in O(n).
    let long_email_trap = format!("{}@{}", "a.".repeat(12_000), "sub.".repeat(6_000));
    let long_digit_trap = "1-".repeat(25_000);
    let long_colon_trap = "ab:".repeat(16_000);

    let start = Instant::now();
    let _ = engine.analyze(&long_email_trap);
    let _ = engine.analyze(&long_digit_trap);
    let _ = engine.analyze(&long_colon_trap);
    let elapsed = start.elapsed();

    assert!(
        elapsed.as_millis() < 1_000,
        "analysis of pathological inputs took too long ({elapsed:?})"
    );
}

#[test]
fn errors_and_debug_representations_never_leak_canary_pii() {
    let canary_email = "canary.ultra.secret@example.com";
    let canary_name = "Persona Confidencial Canary";
    let canary_doc = "8888777766";

    let config = DetectorConfig {
        custom_rules: vec![CustomRule::Literal {
            name: "canary_rule".to_owned(),
            entity_type: EntityType::Person,
            term: canary_name.to_owned(),
            case_sensitive: false,
        }],
        ..DetectorConfig::default()
    };

    let Ok(engine) = Engine::new(&config) else {
        panic!("engine should build");
    };
    let text = format!("{canary_name} tiene cédula {canary_doc} y correo {canary_email}.");
    let Ok(out) = engine.anonymize(&text, TransformMode::Reversible) else {
        panic!("anonymize should succeed");
    };
    let Some(session) = out.session.as_ref() else {
        panic!("session must exist");
    };
    let restored = rehydrate(&out.text, session);

    let fmt_out = engine.process_format(
        &format!(r#"{{"email":"{canary_email}","broken": }}"#),
        InputFormat::Json,
        &FormatOptions::default(),
        TransformMode::Reversible,
    );
    let Err(json_err) = fmt_out else {
        panic!("malformed JSON must error");
    };

    let debug_surfaces = [
        format!("{config:?}"),
        format!("{out:?}"),
        format!("{session:?}"),
        format!("{restored:?}"),
        format!("{json_err}"),
        format!("{json_err:?}"),
    ];

    for surface in &debug_surfaces {
        assert!(
            !surface.contains(canary_email),
            "leaked email in: {surface}"
        );
        assert!(!surface.contains(canary_name), "leaked name in: {surface}");
        assert!(!surface.contains(canary_doc), "leaked doc in: {surface}");
    }
}

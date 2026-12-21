//! Reversible pseudonymization session map and anonymization statistics.
//!
//! Security properties:
//! - [`SessionMap`] stores original PII values in memory only unless explicitly
//!   encrypted via [`crate::crypto::encrypt_session`].
//! - [`fmt::Debug`] is manually redacted so original values never appear in logs.
//! - [`Drop`] zeroizes every stored sensitive string in memory before deallocation.

use std::collections::{BTreeMap, BTreeSet};
use std::fmt;

use serde::{Deserialize, Serialize};
use zeroize::Zeroize;

use crate::error::{PiiWashError, Result};
use crate::types::{EntityType, TokenLocale};

/// Current schema version of serialized [`SessionMap`] payloads.
pub const SESSION_SCHEMA_VERSION: u16 = 1;

/// Upper bound on numeric token indices and counters accepted from decrypted payloads.
/// Prevents `saturating_add`/overflow infinite loops on crafted `.piiwash.enc` files
/// (especially on 32-bit WebAssembly targets).
pub const MAX_SESSION_COUNTER: usize = 100_000_000;

/// Reversible mapping between generated tokens (`[CORREO_1]`) and original values.
///
/// Reusing the same `SessionMap` across multiple texts, CSV cells, JSON fields,
/// or log lines preserves token consistency across the entire session.
#[derive(Default)]
pub struct SessionMap {
    /// Forward lookup: token (e.g. `"[CORREO_1]"`) -> original sensitive value.
    token_to_value: BTreeMap<String, String>,
    /// Reverse lookup: `token_prefix -> (original_value -> assigned token)`.
    /// Nested structure allows borrowed lookups without allocating a PII copy on cache hits.
    value_to_token: BTreeMap<String, BTreeMap<String, String>>,
    /// Monotonic counter per token prefix (e.g. `"CORREO" -> 2`).
    counters: BTreeMap<String, usize>,
}

impl fmt::Debug for SessionMap {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("SessionMap")
            .field("entry_count", &self.token_to_value.len())
            .field("prefixes", &self.counters.len())
            .finish()
    }
}

impl Drop for SessionMap {
    fn drop(&mut self) {
        for value in self.token_to_value.values_mut() {
            value.zeroize();
        }
        for (mut prefix, entries) in std::mem::take(&mut self.value_to_token) {
            prefix.zeroize();
            for mut original in entries.into_keys() {
                original.zeroize();
            }
        }
    }
}

impl SessionMap {
    /// Creates an empty [`SessionMap`].
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// Returns the number of unique entity mappings stored in this session.
    #[must_use]
    pub fn len(&self) -> usize {
        self.token_to_value.len()
    }

    /// Returns `true` if the session map contains no mappings.
    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.token_to_value.is_empty()
    }

    /// Looks up the original value corresponding to `token`, if present.
    #[must_use]
    pub fn lookup(&self, token: &str) -> Option<&str> {
        self.token_to_value.get(token).map(String::as_str)
    }

    /// Returns an iterator over all token identifiers currently registered in this session.
    pub fn tokens(&self) -> impl Iterator<Item = &str> {
        self.token_to_value.keys().map(String::as_str)
    }

    /// Returns an existing consistent token for `(entity_type, original)`, or
    /// allocates the next collision-free token `[PREFIX_N]` (using default Spanish locale)
    /// that does not already exist in the map or literally inside `source_text`.
    pub fn assign_token(
        &mut self,
        entity_type: &EntityType,
        original: &str,
        source_text: &str,
    ) -> String {
        self.assign_token_for(entity_type, original, source_text, TokenLocale::Es)
    }

    /// Locale-aware variant of [`Self::assign_token`].
    pub fn assign_token_for(
        &mut self,
        entity_type: &EntityType,
        original: &str,
        source_text: &str,
        locale: TokenLocale,
    ) -> String {
        let prefix = entity_type.token_prefix_for(locale);

        if let Some(existing) = self
            .value_to_token
            .get(prefix.as_ref())
            .and_then(|entries| entries.get(original))
        {
            return existing.clone();
        }

        let prefix_owned = prefix.into_owned();
        let counter = self.counters.entry(prefix_owned.clone()).or_insert(0);
        let token = loop {
            let Some(next) = counter.checked_add(1) else {
                break format!("[{prefix_owned}_{}]", usize::MAX);
            };
            *counter = next;
            let candidate = format!("[{prefix_owned}_{next}]");
            if !self.token_to_value.contains_key(&candidate) && !source_text.contains(&candidate) {
                break candidate;
            }
        };

        self.token_to_value
            .insert(token.clone(), original.to_owned());
        self.value_to_token
            .entry(prefix_owned)
            .or_default()
            .insert(original.to_owned(), token.clone());
        token
    }

    /// Fast `O(1)` collision-checked variant using a pre-scanned set of literal tokens
    /// already present in the source document (avoids `O(entities * file_size)` rescans
    /// on multi-megabyte files).
    pub(crate) fn assign_token_with_reserved(
        &mut self,
        entity_type: &EntityType,
        original: &str,
        reserved_tokens: &BTreeSet<String>,
        locale: TokenLocale,
    ) -> String {
        let prefix = entity_type.token_prefix_for(locale);

        if let Some(existing) = self
            .value_to_token
            .get(prefix.as_ref())
            .and_then(|entries| entries.get(original))
        {
            return existing.clone();
        }

        let prefix_owned = prefix.into_owned();
        let counter = self.counters.entry(prefix_owned.clone()).or_insert(0);
        let token = loop {
            let Some(next) = counter.checked_add(1) else {
                break format!("[{prefix_owned}_{}]", usize::MAX);
            };
            *counter = next;
            let candidate = format!("[{prefix_owned}_{next}]");
            if !self.token_to_value.contains_key(&candidate)
                && !reserved_tokens.contains(&candidate)
            {
                break candidate;
            }
        };

        self.token_to_value
            .insert(token.clone(), original.to_owned());
        self.value_to_token
            .entry(prefix_owned)
            .or_default()
            .insert(original.to_owned(), token.clone());
        token
    }

    /// Exports a borrowing view of the session for encrypted serialization without cloning PII.
    pub(crate) fn to_payload_ref(&self) -> SessionMapPayloadRef<'_> {
        SessionMapPayloadRef {
            version: SESSION_SCHEMA_VERSION,
            entries: &self.token_to_value,
            counters: &self.counters,
        }
    }

    /// Exports the session into a deterministic serializable payload.
    #[cfg(test)]
    pub(crate) fn to_payload(&self) -> SessionMapPayload {
        SessionMapPayload {
            version: SESSION_SCHEMA_VERSION,
            entries: self.token_to_value.clone(),
            counters: self.counters.clone(),
        }
    }

    /// Reconstructs a [`SessionMap`] from a decrypted payload.
    ///
    /// Takes ownership of entries out of `payload` so any early error return still
    /// zeroizes all remaining decrypted PII strings via `SessionMapPayload::drop`.
    pub(crate) fn from_payload(mut payload: SessionMapPayload) -> Result<Self> {
        if payload.version != SESSION_SCHEMA_VERSION {
            return Err(PiiWashError::InvalidEncryptedEnvelope {
                reason: "unsupported session schema version".to_owned(),
            });
        }

        let provided_counters = std::mem::take(&mut payload.counters);
        for &count in provided_counters.values() {
            if count > MAX_SESSION_COUNTER {
                return Err(PiiWashError::InvalidEncryptedEnvelope {
                    reason: "session counter exceeds safe bounds".to_owned(),
                });
            }
        }

        let mut map = Self {
            token_to_value: BTreeMap::new(),
            value_to_token: BTreeMap::new(),
            counters: provided_counters,
        };

        let entries = std::mem::take(&mut payload.entries);
        for (token, original) in entries {
            let Some((prefix, idx)) = parse_token_parts(&token) else {
                return Err(PiiWashError::InvalidEncryptedEnvelope {
                    reason: "malformed token entry in session payload".to_owned(),
                });
            };
            if idx == 0 || idx > MAX_SESSION_COUNTER {
                return Err(PiiWashError::InvalidEncryptedEnvelope {
                    reason: "token index outside safe bounds".to_owned(),
                });
            }
            let prefix_owned = prefix.to_owned();
            let counter = map.counters.entry(prefix_owned.clone()).or_insert(0);
            if idx > *counter {
                *counter = idx;
            }
            map.value_to_token
                .entry(prefix_owned)
                .or_default()
                .insert(original.clone(), token.clone());
            map.token_to_value.insert(token, original);
        }

        Ok(map)
    }
}

/// Extracts `(PREFIX, INDEX)` from a token formatted as `[PREFIX_123]`.
fn parse_token_parts(token: &str) -> Option<(&str, usize)> {
    let inner = token.strip_prefix('[')?.strip_suffix(']')?;
    let (prefix, idx_str) = inner.rsplit_once('_')?;
    if prefix.is_empty() || idx_str.is_empty() || !idx_str.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let idx = idx_str.parse::<usize>().ok()?;
    Some((prefix, idx))
}

/// Zero-copy serializable view used when encrypting a [`SessionMap`].
#[derive(Serialize)]
pub(crate) struct SessionMapPayloadRef<'a> {
    pub(crate) version: u16,
    pub(crate) entries: &'a BTreeMap<String, String>,
    pub(crate) counters: &'a BTreeMap<String, usize>,
}

/// Internal versioned representation decrypted from `.piiwash.enc` files.
#[derive(Serialize, Deserialize)]
pub(crate) struct SessionMapPayload {
    pub(crate) version: u16,
    pub(crate) entries: BTreeMap<String, String>,
    pub(crate) counters: BTreeMap<String, usize>,
}

impl Drop for SessionMapPayload {
    fn drop(&mut self) {
        for value in self.entries.values_mut() {
            value.zeroize();
        }
    }
}

/// Non-sensitive summary statistics produced during anonymization.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct AnonymizationStats {
    /// Total number of replacements performed.
    pub total_replacements: usize,
    /// Number of distinct entity values replaced (exact count in reversible mode,
    /// distinct original values seen during this run in irreversible mode).
    pub unique_entities: usize,
    /// Replacement counts grouped by category prefix (e.g., `CORREO`, `DOCUMENTO`).
    pub counts_by_type: BTreeMap<String, usize>,
}

impl AnonymizationStats {
    /// Accumulates a single replacement into the statistics tracker using `locale`.
    pub(crate) fn record(&mut self, entity_type: &EntityType, locale: TokenLocale) {
        self.total_replacements += 1;
        let prefix = entity_type.token_prefix_for(locale);
        if let Some(count) = self.counts_by_type.get_mut(prefix.as_ref()) {
            *count += 1;
        } else {
            self.counts_by_type.insert(prefix.into_owned(), 1);
        }
    }

    /// Merges another [`AnonymizationStats`] into `self` (useful when aggregating chunks or fields).
    pub fn merge(&mut self, other: &Self) {
        self.total_replacements += other.total_replacements;
        for (k, v) in &other.counts_by_type {
            *self.counts_by_type.entry(k.clone()).or_insert(0) += v;
        }
    }

    /// Sets `unique_entities` from a set of distinct keys.
    pub(crate) fn set_unique_count(&mut self, count: usize) {
        self.unique_entities = count;
    }
}

/// Helper to count distinct values seen in irreversible mode without retaining them afterward.
pub(crate) struct EphemeralUniquenessTracker {
    seen: BTreeMap<String, BTreeSet<String>>,
    unique_count: usize,
}

impl EphemeralUniquenessTracker {
    pub(crate) fn new() -> Self {
        Self {
            seen: BTreeMap::new(),
            unique_count: 0,
        }
    }

    pub(crate) fn insert(&mut self, entity_type: &EntityType, original: &str, locale: TokenLocale) {
        let prefix = entity_type.token_prefix_for(locale);
        if let Some(values) = self.seen.get_mut(prefix.as_ref()) {
            if !values.contains(original) {
                values.insert(original.to_owned());
                self.unique_count += 1;
            }
            return;
        }
        let mut values = BTreeSet::new();
        values.insert(original.to_owned());
        self.seen.insert(prefix.into_owned(), values);
        self.unique_count += 1;
    }

    pub(crate) fn len(&self) -> usize {
        self.unique_count
    }
}

impl Drop for EphemeralUniquenessTracker {
    fn drop(&mut self) {
        for (mut prefix, values) in std::mem::take(&mut self.seen) {
            prefix.zeroize();
            for mut val in values {
                val.zeroize();
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn assigns_consistent_tokens_and_avoids_collisions_with_source_text() {
        let mut session = SessionMap::new();
        let source = "Texto previo con [CORREO_1] literal y correo real ana@example.com";

        let t1 = session.assign_token(&EntityType::Email, "ana@example.com", source);
        let t2 = session.assign_token(&EntityType::Email, "ana@example.com", source);
        let t3 = session.assign_token(&EntityType::Email, "luis@example.org", source);

        assert_eq!(t1, "[CORREO_2]");
        assert_eq!(t2, "[CORREO_2]");
        assert_eq!(t3, "[CORREO_3]");
        assert_eq!(session.lookup("[CORREO_2]"), Some("ana@example.com"));
        assert_eq!(session.lookup("[CORREO_1]"), None);
        assert_eq!(session.len(), 2);
    }

    #[test]
    fn debug_representation_never_leaks_original_values() {
        let mut session = SessionMap::new();
        session.assign_token(&EntityType::Email, "secreto@example.com", "");
        session.assign_token(&EntityType::DocumentId, "1098765432", "");

        let debug_str = format!("{session:?}");
        assert!(debug_str.contains("entry_count: 2"));
        assert!(!debug_str.contains("secreto@example.com"));
        assert!(!debug_str.contains("1098765432"));
    }

    #[test]
    fn payload_roundtrip_reconstructs_reverse_lookup() {
        let mut session = SessionMap::new();
        let tok = session.assign_token(&EntityType::Email, "ana@example.com", "");
        assert_eq!(tok, "[CORREO_1]");

        let payload = session.to_payload();
        let Ok(mut restored) = SessionMap::from_payload(payload) else {
            panic!("valid payload should restore cleanly");
        };

        assert_eq!(restored.lookup("[CORREO_1]"), Some("ana@example.com"));
        // Re-assigning the same value must return the existing token, not [CORREO_2].
        let again = restored.assign_token(&EntityType::Email, "ana@example.com", "");
        assert_eq!(again, "[CORREO_1]");
        // A new email advances to [CORREO_2].
        let next = restored.assign_token(&EntityType::Email, "otro@example.org", "");
        assert_eq!(next, "[CORREO_2]");
    }

    #[test]
    fn from_payload_rejects_excessive_counters_and_zero_token_index() {
        let mut counters = BTreeMap::new();
        counters.insert("CORREO".to_owned(), usize::MAX);
        let payload = SessionMapPayload {
            version: SESSION_SCHEMA_VERSION,
            entries: BTreeMap::new(),
            counters,
        };
        assert!(matches!(
            SessionMap::from_payload(payload),
            Err(PiiWashError::InvalidEncryptedEnvelope { .. })
        ));

        let mut entries = BTreeMap::new();
        entries.insert("[CORREO_0]".to_owned(), "ana@example.com".to_owned());
        let zero_payload = SessionMapPayload {
            version: SESSION_SCHEMA_VERSION,
            entries,
            counters: BTreeMap::new(),
        };
        assert!(matches!(
            SessionMap::from_payload(zero_payload),
            Err(PiiWashError::InvalidEncryptedEnvelope { .. })
        ));
    }
}

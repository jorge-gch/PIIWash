//! PII detector trait and built-in detector implementations.

pub mod credit_card;
pub mod custom;
pub mod document_id;
pub mod email;
pub mod ip;
pub mod phone;

use crate::types::Detection;

/// Common interface implemented by all PII detectors.
///
/// Implementations must be deterministic, side-effect free, and thread-safe
/// (`Send + Sync`) so an [`crate::Analyzer`] can be reused across requests or
/// worker threads without recompiling regular expressions.
pub trait Detector: Send + Sync {
    /// Returns a stable, unique identifier for this detector (e.g. `"builtin.email"`).
    fn id(&self) -> &'static str;

    /// Scans `text` and returns all candidate detections found by this detector.
    ///
    /// Returned spans must be valid UTF-8 byte ranges within `text`. Overlapping
    /// detections across detectors are resolved later by [`crate::resolver::resolve_overlaps`].
    fn detect(&self, text: &str) -> Vec<Detection>;
}

/// Checks whether the character immediately before `byte_idx` is alphanumeric or underscore.
pub(crate) fn preceded_by_word_char(text: &str, byte_idx: usize) -> bool {
    text.get(..byte_idx)
        .and_then(|prefix| prefix.chars().next_back())
        .is_some_and(|ch| ch.is_alphanumeric() || ch == '_')
}

/// Checks whether the character immediately at `byte_idx` is alphanumeric or underscore.
pub(crate) fn followed_by_word_char(text: &str, byte_idx: usize) -> bool {
    text.get(byte_idx..)
        .and_then(|suffix| suffix.chars().next())
        .is_some_and(|ch| ch.is_alphanumeric() || ch == '_')
}

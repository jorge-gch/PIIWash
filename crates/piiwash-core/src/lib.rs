//! Core engine for PIIWash.
//!
//! This crate is intentionally pure (no filesystem I/O, no network access)
//! so it compiles cleanly to both native targets (CLI) and WebAssembly (Web).

#![forbid(unsafe_code)]

pub mod analyzer;
pub mod crypto;
pub mod detector;
pub mod engine;
pub mod error;
pub mod formats;
pub mod resolver;
pub mod rules;
pub mod session;
pub mod types;

pub use analyzer::Analyzer;
pub use crypto::{KdfParams, decrypt_session, encrypt_session, encrypt_session_with_params};
pub use detector::Detector;
pub use engine::{
    AnonymizeOutput, Engine, IrreversibleStyle, RehydrateReport, TransformMode, apply_detections,
    apply_detections_with_locale, apply_irreversible, apply_irreversible_with_locale,
    apply_reversible_with_session, apply_reversible_with_session_and_locale, rehydrate,
};
pub use error::{PiiWashError, Result};
pub use formats::{CsvOptions, FormatOptions, FormatOutput, InputFormat, JsonOptions};
pub use rules::{
    MAX_CUSTOM_RULES_PER_PACK, MAX_RULE_PACK_BYTES, RULE_PACK_FORMAT_V1, RulePack,
    RulePackDetectors,
};
pub use session::{AnonymizationStats, SessionMap};
pub use types::{Confidence, CustomRule, Detection, DetectorConfig, EntityType, Span, TokenLocale};

/// Returns the semantic version of the `piiwash-core` engine.
#[must_use]
pub const fn version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn version_is_non_empty() {
        assert!(!version().is_empty());
        assert_eq!(version(), "0.1.0");
    }
}

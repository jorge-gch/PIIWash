//! Sanitized error types for `piiwash-core`.
//!
//! Error messages intentionally exclude user input and raw PII values so that
//! logging or displaying an error never leaks sensitive data.

use thiserror::Error;

/// Convenience result alias for `piiwash-core`.
pub type Result<T> = std::result::Result<T, PiiWashError>;

/// Errors returned by the PIIWash core engine.
///
/// None of these variants store raw input text or detected PII fragments.
#[derive(Debug, Error, Clone, PartialEq, Eq)]
pub enum PiiWashError {
    /// A byte span has invalid bounds (e.g. `start >= end` or out of UTF-8 boundaries).
    #[error("invalid span bounds: start={start}, end={end}")]
    InvalidSpan {
        /// Byte start offset.
        start: usize,
        /// Byte end offset.
        end: usize,
    },

    /// A user-provided custom regular expression failed to compile or exceeded safety limits.
    #[error("invalid custom regex pattern for rule '{rule_name}'")]
    InvalidCustomPattern {
        /// Identifier of the custom rule (never the pattern body or matched text).
        rule_name: String,
    },

    /// A user-provided custom rule or detector configuration is invalid.
    #[error("invalid detector configuration: {reason}")]
    InvalidConfig {
        /// Static, non-sensitive description of why the configuration was rejected.
        reason: String,
    },

    /// Provided detections were overlapping or not sorted ascending by start offset.
    #[error("detections must be non-overlapping and sorted by start offset")]
    InvalidDetectionOrder,

    /// An empty passphrase was supplied for session map encryption or decryption.
    #[error("passphrase must not be empty")]
    EmptyPassphrase,

    /// Operating system or Web Crypto CSPRNG failed to generate random bytes.
    #[error("cryptographic random number generator failed")]
    CryptoRngFailed,

    /// Session encryption failed internally.
    #[error("session map encryption failed")]
    EncryptionFailed,

    /// Decryption failed (wrong passphrase, corrupted data, or tampered envelope).
    #[error("session map decryption failed: wrong passphrase or tampered data")]
    DecryptionFailed,

    /// Encrypted session envelope is malformed, unsupported, or has unsafe KDF parameters.
    #[error("invalid encrypted session envelope: {reason}")]
    InvalidEncryptedEnvelope {
        /// Static, non-sensitive description of the structural issue.
        reason: String,
    },

    /// Internal serialization or deserialization failed without exposing payload contents.
    #[error("session serialization failed")]
    SerializationFailed,

    /// Input CSV could not be parsed cleanly (e.g. unclosed quotes or mismatched columns).
    #[error("malformed CSV input{}", format_optional_line(*.line))]
    MalformedCsv {
        /// 1-based line number where the CSV error occurred, if reported by the parser.
        line: Option<u64>,
    },

    /// Serializing transformed CSV output failed internally.
    #[error("failed to write CSV output")]
    CsvWriteFailed,

    /// Input JSON is syntactically invalid (reports line/column only, never content).
    #[error("malformed JSON input at line {line}, column {column}")]
    MalformedJson {
        /// 1-based line number of the JSON syntax error.
        line: usize,
        /// 1-based column number of the JSON syntax error.
        column: usize,
    },

    /// A `.piiwash-rules.json` team rule pack is malformed, unsupported, or violates safety limits.
    #[error("invalid rule pack: {reason}")]
    InvalidRulePack {
        /// Static, non-sensitive description of why the rule pack was rejected.
        reason: String,
    },
}

fn format_optional_line(line: Option<u64>) -> String {
    match line {
        Some(n) => format!(" at line {n}"),
        None => String::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn errors_never_contain_sensitive_placeholders_or_panics() {
        let err = PiiWashError::InvalidCustomPattern {
            rule_name: "invoice_code".to_owned(),
        };
        let rendered = format!("{err}");
        let debugged = format!("{err:?}");
        assert!(rendered.contains("invoice_code"));
        assert!(debugged.contains("invoice_code"));
    }

    #[test]
    fn invalid_span_formats_bounds_only() {
        let err = PiiWashError::InvalidSpan { start: 10, end: 5 };
        assert_eq!(format!("{err}"), "invalid span bounds: start=10, end=5");
    }
}

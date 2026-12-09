//! Sanitized error types for the PIIWash CLI.

use std::fmt;

use piiwash_core::PiiWashError;

/// Result alias used across `piiwash-cli`.
pub type CliResult<T> = std::result::Result<T, CliError>;

/// Errors returned by CLI operations without exposing raw PII content.
#[derive(Debug)]
pub enum CliError {
    /// Core engine error (already sanitized).
    Core(PiiWashError),
    /// Filesystem or stdio I/O failure with static context.
    Io {
        /// Short description of the operation that failed (e.g. "reading input").
        context: &'static str,
        /// Underlying I/O error kind/message.
        source: std::io::Error,
    },
    /// Invalid CLI flag or user argument combination.
    Usage(String),
    /// Passphrase confirmation did not match or passphrase was empty.
    Passphrase(String),
    /// JSON serialization failed for `--json` CLI output.
    JsonOutput,
}

impl From<PiiWashError> for CliError {
    fn from(value: PiiWashError) -> Self {
        Self::Core(value)
    }
}

impl fmt::Display for CliError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Core(err) => write!(f, "{err}"),
            Self::Io { context, source } => write!(f, "I/O error while {context}: {source}"),
            Self::Usage(msg) => write!(f, "invalid argument: {msg}"),
            Self::Passphrase(msg) => write!(f, "passphrase error: {msg}"),
            Self::JsonOutput => write!(f, "failed to serialize JSON output"),
        }
    }
}

impl std::error::Error for CliError {}

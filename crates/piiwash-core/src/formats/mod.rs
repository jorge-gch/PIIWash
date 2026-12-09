//! Format-aware processors for plain text, CSV, JSON, and logs.

pub mod csv;
pub mod json;
pub mod log;
pub mod plain;

use std::fmt;

use serde::{Deserialize, Serialize};

use crate::engine::{Engine, TransformMode};
use crate::error::Result;
use crate::session::{AnonymizationStats, SessionMap};

/// Supported input document formats.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum InputFormat {
    /// Unstructured plain text.
    #[default]
    Plain,
    /// Delimiter-separated tabular data (CSV / TSV / semicolon-delimited).
    Csv,
    /// Structured JSON document.
    Json,
    /// Line-oriented application logs (plain, `key=value`, or JSONL/NDJSON).
    Log,
}

impl InputFormat {
    /// Infers a format from a file extension (case-insensitive, with or without leading dot).
    #[must_use]
    pub fn from_extension(ext: &str) -> Self {
        let normalized = ext.trim_start_matches('.').to_ascii_lowercase();
        match normalized.as_str() {
            "csv" | "tsv" => Self::Csv,
            "json" => Self::Json,
            "log" | "jsonl" | "ndjson" => Self::Log,
            _ => Self::Plain,
        }
    }
}

/// Options controlling CSV parsing and serialization.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct CsvOptions {
    /// Explicit delimiter byte (e.g. `b','`, `b';'`, `b'\t'`).
    /// When `None`, the delimiter is auto-detected from the first non-empty line.
    pub delimiter: Option<u8>,
    /// Whether the first row is a header row that should be preserved verbatim.
    pub has_headers: bool,
}

impl Default for CsvOptions {
    fn default() -> Self {
        Self {
            delimiter: None,
            has_headers: true,
        }
    }
}

/// Options controlling JSON transformation and serialization.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct JsonOptions {
    /// Whether to format output JSON with indentation (`true`) or compact (`false`).
    pub pretty: bool,
    /// Whether to also anonymize object keys (default `false` to preserve schema).
    pub anonymize_keys: bool,
}

impl Default for JsonOptions {
    fn default() -> Self {
        Self {
            pretty: true,
            anonymize_keys: false,
        }
    }
}

/// Combined format-specific options passed to [`Engine::process_format`].
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct FormatOptions {
    /// CSV-specific options.
    #[serde(default)]
    pub csv: CsvOptions,
    /// JSON-specific options.
    #[serde(default)]
    pub json: JsonOptions,
}

/// Output produced by any format processor.
///
/// Implements a redacted [`fmt::Debug`] so transformed/sensitive content is never logged.
pub struct FormatOutput {
    /// Transformed document preserving the structure of the input format.
    pub text: String,
    /// Non-sensitive replacement statistics across the entire document.
    pub stats: AnonymizationStats,
    /// Reversible session map (`Some` in reversible mode, strictly `None` in irreversible mode).
    pub session: Option<SessionMap>,
    /// Non-sensitive structural warnings (e.g., malformed JSON log lines handled via fallback).
    pub warnings: Vec<String>,
}

impl fmt::Debug for FormatOutput {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("FormatOutput")
            .field("output_len", &self.text.len())
            .field("stats", &self.stats)
            .field("has_session", &self.session.is_some())
            .field("warning_count", &self.warnings.len())
            .finish()
    }
}

/// Dispatches `input` to the appropriate format processor.
///
/// # Errors
/// Propagates sanitized format or transformation errors.
pub fn process(
    engine: &Engine,
    input: &str,
    format: InputFormat,
    options: &FormatOptions,
    mode: TransformMode,
) -> Result<FormatOutput> {
    match format {
        InputFormat::Plain => plain::process(engine, input, mode),
        InputFormat::Csv => csv::process(engine, input, &options.csv, mode),
        InputFormat::Json => json::process(engine, input, &options.json, mode),
        InputFormat::Log => log::process(engine, input, mode),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn infers_format_from_file_extension() {
        assert_eq!(InputFormat::from_extension("csv"), InputFormat::Csv);
        assert_eq!(InputFormat::from_extension(".TSV"), InputFormat::Csv);
        assert_eq!(InputFormat::from_extension("json"), InputFormat::Json);
        assert_eq!(InputFormat::from_extension(".log"), InputFormat::Log);
        assert_eq!(InputFormat::from_extension("jsonl"), InputFormat::Log);
        assert_eq!(InputFormat::from_extension("ndjson"), InputFormat::Log);
        assert_eq!(InputFormat::from_extension("txt"), InputFormat::Plain);
        assert_eq!(InputFormat::from_extension("md"), InputFormat::Plain);
    }
}

//! Line-oriented log processor supporting plain logs, `key=value`, and JSONL/NDJSON.

use crate::engine::{Engine, TransformMode, TransformState};
use crate::error::Result;
use crate::formats::FormatOutput;
use crate::formats::json::process_json_line;
use crate::session::AnonymizationStats;

/// Splits a line into its content without line ending and its original ending (`\r\n`, `\n`, or `""`).
fn split_line_ending(line_with_ending: &str) -> (&str, &str) {
    if let Some(stripped) = line_with_ending.strip_suffix("\r\n") {
        (stripped, "\r\n")
    } else if let Some(stripped) = line_with_ending.strip_suffix('\n') {
        (stripped, "\n")
    } else {
        (line_with_ending, "")
    }
}

/// Processes mixed application logs line-by-line while preserving timestamps, log levels,
/// line endings, and token consistency across all lines.
///
/// Lines looking like JSON objects (`{...}`) are parsed as JSONL so quotes and escaping stay valid;
/// if a JSON log line is truncated or malformed, a non-sensitive warning is recorded and the line
/// is still anonymized via plain-text fallback so PII is never left exposed.
///
/// # Errors
/// Propagates internal span validation errors if any occur.
pub fn process(engine: &Engine, input: &str, mode: TransformMode) -> Result<FormatOutput> {
    let mut state = TransformState::new(mode, input, engine.token_locale());
    let mut stats = AnonymizationStats::default();
    let mut warnings = Vec::new();
    let mut out = String::with_capacity(input.len());

    for (idx, raw_line) in input.split_inclusive('\n').enumerate() {
        let line_no = idx + 1;
        let (body, ending) = split_line_ending(raw_line);
        let trimmed = body.trim();

        let transformed_body = if trimmed.starts_with('{') && trimmed.ends_with('}') {
            if let Ok(json_out) = process_json_line(engine, trimmed, &mut state, &mut stats) {
                json_out
            } else {
                warnings.push(format!(
                    "line {line_no}: malformed JSON log entry; processed using plain-text fallback"
                ));
                state.transform_fragment(engine, body, &mut stats)?
            }
        } else {
            state.transform_fragment(engine, body, &mut stats)?
        };

        out.push_str(&transformed_body);
        out.push_str(ending);
    }

    let session = state.finish(&mut stats);

    Ok(FormatOutput {
        text: out,
        stats,
        session,
        warnings,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::engine::rehydrate;

    #[test]
    fn processes_mixed_sample_log_preserving_structure_and_consistency() {
        let Ok(engine) = Engine::with_defaults() else {
            panic!("default engine should initialize");
        };
        let sample = include_str!("../../../../fixtures/sample.log");

        let Ok(out) = process(&engine, sample, TransformMode::Reversible) else {
            panic!("sample.log should process cleanly");
        };

        assert!(out.warnings.is_empty());
        assert!(!out.text.contains("ana.torres@example.com"));
        assert!(!out.text.contains("luis.gomez@example.org"));
        assert!(!out.text.contains("4111-1111-1111-1111"));
        assert!(!out.text.contains("192.0.2.42"));
        assert!(!out.text.contains("198.51.100.7"));
        assert!(!out.text.contains("2001:db8::42"));
        assert!(!out.text.contains("12345678A"));

        // Verify timestamps and JSONL validity on line 3.
        let lines: Vec<&str> = out.text.lines().collect();
        assert_eq!(lines.len(), 4);
        assert!(lines[0].starts_with("2026-01-15T10:15:01Z INFO auth user=[CORREO_1] ip=[IP_1]"));
        let Ok(jsonl) = serde_json::from_str::<serde_json::Value>(lines[2]) else {
            panic!("JSONL line must remain valid JSON");
        };
        assert_eq!(jsonl["level"], "info");
        assert_eq!(jsonl["email"], "[CORREO_2]");
        assert_eq!(jsonl["doc"], "DNI [DOCUMENTO_1]");

        // Full log rehydration restores original emails, IPs, card, phone, and DNI.
        let Some(session) = out.session else {
            panic!("reversible mode must return a session");
        };
        let restored = rehydrate(&out.text, &session);
        assert!(restored.text.contains("ana.torres@example.com"));
        assert!(restored.text.contains("luis.gomez@example.org"));
        assert!(restored.text.contains("DNI 12345678A"));
        assert!(restored.unknown_tokens.is_empty());
    }

    #[test]
    fn falls_back_safely_on_corrupted_json_log_line_without_leaving_pii_exposed() {
        let Ok(engine) = Engine::with_defaults() else {
            panic!("default engine should initialize");
        };
        let broken_log = "{\"level\":\"err\",\"email\":\"secreto@example.com\", BROKEN}\n";

        let Ok(out) = process(&engine, broken_log, TransformMode::Reversible) else {
            panic!("log processor should recover gracefully");
        };
        assert_eq!(out.warnings.len(), 1);
        assert!(out.warnings[0].contains("line 1"));
        assert!(!out.warnings[0].contains("secreto@example.com"));
        assert!(!out.text.contains("secreto@example.com"));
        assert!(out.text.contains("[CORREO_1]"));
    }
}

//! Structure-preserving CSV processor (rows, columns, quotes, and delimiters).

use csv::{ReaderBuilder, Terminator, WriterBuilder};

use crate::engine::{Engine, TransformMode, TransformState};
use crate::error::{PiiWashError, Result};
use crate::formats::{CsvOptions, FormatOutput};
use crate::session::AnonymizationStats;

/// Auto-detects the most likely CSV delimiter from the first non-empty line,
/// ignoring characters inside double-quoted fields.
#[must_use]
pub fn detect_delimiter(input: &str) -> u8 {
    let Some(first_line) = input.lines().find(|line| !line.trim().is_empty()) else {
        return b',';
    };

    let candidates = *b",;\t|";
    let mut counts = [0usize; 4];
    let mut in_quotes = false;

    for byte in first_line.bytes() {
        if byte == b'"' {
            in_quotes = !in_quotes;
        } else if !in_quotes {
            for (idx, candidate) in candidates.iter().enumerate() {
                if byte == *candidate {
                    counts[idx] += 1;
                }
            }
        }
    }

    let mut best_idx = 0usize;
    let mut best_count = 0usize;
    for (idx, &count) in counts.iter().enumerate() {
        if count > best_count {
            best_count = count;
            best_idx = idx;
        }
    }

    if best_count == 0 {
        b','
    } else {
        candidates[best_idx]
    }
}

/// Processes CSV input cell-by-cell while preserving headers, rows, column count,
/// quoting rules, and delimiter.
///
/// # Errors
/// Returns [`PiiWashError::MalformedCsv`] (with line number only, never row content)
/// if the CSV has unclosed quotes or inconsistent column counts.
pub fn process(
    engine: &Engine,
    input: &str,
    options: &CsvOptions,
    mode: TransformMode,
) -> Result<FormatOutput> {
    if input.is_empty() {
        return Ok(FormatOutput {
            text: String::new(),
            stats: AnonymizationStats::default(),
            session: matches!(mode, TransformMode::Reversible).then_some(crate::SessionMap::new()),
            warnings: Vec::new(),
        });
    }

    let delimiter = options.delimiter.unwrap_or_else(|| detect_delimiter(input));
    let terminator = if input.contains("\r\n") {
        Terminator::CRLF
    } else {
        Terminator::Any(b'\n')
    };

    let mut reader = ReaderBuilder::new()
        .delimiter(delimiter)
        .has_headers(options.has_headers)
        .flexible(false)
        .from_reader(input.as_bytes());

    let mut writer = WriterBuilder::new()
        .delimiter(delimiter)
        .terminator(terminator)
        .from_writer(Vec::new());

    let mut state = TransformState::new(mode, input, engine.token_locale());
    let mut stats = AnonymizationStats::default();

    if options.has_headers {
        let headers = reader.headers().map_err(|e| PiiWashError::MalformedCsv {
            line: e.position().map(csv::Position::line),
        })?;
        writer
            .write_record(headers)
            .map_err(|_| PiiWashError::CsvWriteFailed)?;
    }

    for record_res in reader.records() {
        let record = record_res.map_err(|e| PiiWashError::MalformedCsv {
            line: e.position().map(csv::Position::line),
        })?;

        let mut transformed_cells = Vec::with_capacity(record.len());
        for cell in &record {
            let new_cell = state.transform_fragment(engine, cell, &mut stats)?;
            transformed_cells.push(new_cell);
        }

        writer
            .write_record(&transformed_cells)
            .map_err(|_| PiiWashError::CsvWriteFailed)?;
    }

    let bytes = writer
        .into_inner()
        .map_err(|_| PiiWashError::CsvWriteFailed)?;
    let text = String::from_utf8(bytes).map_err(|_| PiiWashError::CsvWriteFailed)?;
    let session = state.finish(&mut stats);

    Ok(FormatOutput {
        text,
        stats,
        session,
        warnings: Vec::new(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::engine::{IrreversibleStyle, rehydrate};

    #[test]
    fn processes_sample_csv_preserving_rows_columns_quotes_and_consistency() {
        let Ok(engine) = Engine::with_defaults() else {
            panic!("default engine should initialize");
        };
        let sample = include_str!("../../../../fixtures/sample.csv");

        let Ok(out) = process(
            &engine,
            sample,
            &CsvOptions::default(),
            TransformMode::Reversible,
        ) else {
            panic!("sample.csv should process cleanly");
        };

        // Output must remain valid CSV with exact same headers, row count, and column count.
        let mut rdr = ReaderBuilder::new().from_reader(out.text.as_bytes());
        let Ok(headers) = rdr.headers() else {
            panic!("output CSV headers should parse");
        };
        assert_eq!(
            headers,
            vec!["id", "nombre", "correo", "telefono", "ip", "notas"]
        );

        let rows: Vec<csv::StringRecord> =
            rdr.records().filter_map(std::result::Result::ok).collect();
        assert_eq!(rows.len(), 3);
        assert!(rows.iter().all(|r| r.len() == 6));

        // Repeated email in row 1 and row 3 must share `[CORREO_1]`.
        assert_eq!(&rows[0][2], "[CORREO_1]");
        assert_eq!(&rows[2][2], "[CORREO_1]");
        assert_eq!(&rows[1][2], "[CORREO_2]");
        // Quoted field with internal comma preserved cleanly.
        assert_eq!(&rows[0][1], "Torres, Ana");
        assert_eq!(&rows[0][5], "Cliente verificada, CC [DOCUMENTO_1]");
        assert_eq!(&rows[1][5], "Tarjeta de prueba [TARJETA_1]");

        // Full CSV rehydration restores every original value.
        let Some(session) = out.session else {
            panic!("reversible mode must return a session");
        };
        let restored = rehydrate(&out.text, &session);
        assert!(restored.text.contains("ana.torres@example.com"));
        assert!(restored.text.contains("4111111111111111"));
        assert!(restored.text.contains("1000000123"));
        assert!(restored.unknown_tokens.is_empty());
    }

    #[test]
    fn autodetects_semicolon_delimiter_and_supports_irreversible_mode() {
        let Ok(engine) = Engine::with_defaults() else {
            panic!("default engine should initialize");
        };
        let input =
            "usuario;correo;ip\n1;ana@example.com;192.0.2.42\n2;ana@example.com;198.51.100.7\n";
        assert_eq!(detect_delimiter(input), b';');

        let Ok(out) = process(
            &engine,
            input,
            &CsvOptions::default(),
            TransformMode::Irreversible {
                style: IrreversibleStyle::CategoryTag,
            },
        ) else {
            panic!("semicolon CSV should succeed");
        };
        assert_eq!(
            out.text,
            "usuario;correo;ip\n1;[CORREO];[IP]\n2;[CORREO];[IP]\n"
        );
        assert!(out.session.is_none());
        assert_eq!(out.stats.total_replacements, 4);
        assert_eq!(out.stats.unique_entities, 3);
    }

    #[test]
    fn rejects_malformed_csv_with_sanitized_error() {
        let Ok(engine) = Engine::with_defaults() else {
            panic!("default engine should initialize");
        };
        let malformed = "col1,col2\nval1,secreto@example.com,extra_col\n";
        let res = process(
            &engine,
            malformed,
            &CsvOptions::default(),
            TransformMode::Reversible,
        );
        assert!(matches!(
            res,
            Err(PiiWashError::MalformedCsv { line: Some(2) })
        ));
        if let Err(err) = res {
            assert!(!format!("{err}").contains("secreto@example.com"));
        }
    }
}

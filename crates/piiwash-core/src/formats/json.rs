//! Structure-preserving JSON processor (hierarchy, keys, and native types intact).

use serde_json::{Map, Value};

use crate::engine::{Engine, TransformMode, TransformState};
use crate::error::{PiiWashError, Result};
use crate::formats::{FormatOutput, JsonOptions};
use crate::session::AnonymizationStats;

fn transform_value(
    engine: &Engine,
    value: Value,
    options: &JsonOptions,
    state: &mut TransformState,
    stats: &mut AnonymizationStats,
) -> Result<Value> {
    match value {
        Value::String(s) => {
            let transformed = state.transform_fragment(engine, &s, stats)?;
            Ok(Value::String(transformed))
        }
        Value::Array(items) => {
            let mut out = Vec::with_capacity(items.len());
            for item in items {
                out.push(transform_value(engine, item, options, state, stats)?);
            }
            Ok(Value::Array(out))
        }
        Value::Object(map) => {
            let mut out = Map::with_capacity(map.len());
            for (k, v) in map {
                let new_key = if options.anonymize_keys {
                    state.transform_fragment(engine, &k, stats)?
                } else {
                    k
                };
                let new_val = transform_value(engine, v, options, state, stats)?;
                out.insert(new_key, new_val);
            }
            Ok(Value::Object(out))
        }
        other @ (Value::Null | Value::Bool(_) | Value::Number(_)) => Ok(other),
    }
}

/// Processes a JSON document recursively, transforming string values while preserving
/// hierarchy, arrays, object keys, booleans, nulls, and numeric types.
///
/// # Errors
/// Returns [`PiiWashError::MalformedJson`] (reporting line/column only, never content)
/// if `input` is not valid JSON.
pub fn process(
    engine: &Engine,
    input: &str,
    options: &JsonOptions,
    mode: TransformMode,
) -> Result<FormatOutput> {
    let parsed: Value = serde_json::from_str(input).map_err(|err| PiiWashError::MalformedJson {
        line: err.line(),
        column: err.column(),
    })?;

    let mut state = TransformState::new(mode, input, engine.token_locale());
    let mut stats = AnonymizationStats::default();

    let transformed = transform_value(engine, parsed, options, &mut state, &mut stats)?;
    let text = if options.pretty {
        serde_json::to_string_pretty(&transformed)
    } else {
        serde_json::to_string(&transformed)
    }
    .map_err(|_| PiiWashError::SerializationFailed)?;

    let session = state.finish(&mut stats);

    Ok(FormatOutput {
        text,
        stats,
        session,
        warnings: Vec::new(),
    })
}

/// Internal helper used by the log processor to anonymize a single JSONL line
/// sharing the log file's `TransformState`.
pub(crate) fn process_json_line(
    engine: &Engine,
    line: &str,
    state: &mut TransformState,
    stats: &mut AnonymizationStats,
) -> std::result::Result<String, ()> {
    let parsed: Value = serde_json::from_str(line).map_err(|_| ())?;
    if !parsed.is_object() {
        return Err(());
    }
    let opts = JsonOptions {
        pretty: false,
        anonymize_keys: false,
    };
    let transformed = transform_value(engine, parsed, &opts, state, stats).map_err(|_| ())?;
    serde_json::to_string(&transformed).map_err(|_| ())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::engine::rehydrate;

    #[test]
    fn processes_sample_json_preserving_schema_types_and_consistency() {
        let Ok(engine) = Engine::with_defaults() else {
            panic!("default engine should initialize");
        };
        let sample = include_str!("../../../../fixtures/sample.json");

        let Ok(out) = process(
            &engine,
            sample,
            &JsonOptions::default(),
            TransformMode::Reversible,
        ) else {
            panic!("sample.json should process cleanly");
        };

        // Output must remain valid JSON with native booleans/numbers/keys intact.
        let Ok(val) = serde_json::from_str::<Value>(&out.text) else {
            panic!("anonymized JSON must remain valid JSON");
        };
        assert_eq!(val["active"], Value::Bool(true));
        assert_eq!(val["retries"], Value::from(2));
        assert_eq!(val["payment"]["amount"], Value::from(49.99));
        assert_eq!(val["customer"]["document"], Value::from("CC [DOCUMENTO_1]"));
        assert_eq!(val["customer"]["email"], Value::from("[CORREO_1]"));
        // `backup_email` has the same value -> must reuse `[CORREO_1]`.
        assert_eq!(val["customer"]["backup_email"], Value::from("[CORREO_1]"));
        assert_eq!(val["payment"]["test_card"], Value::from("[TARJETA_1]"));
        assert_eq!(val["network"]["ipv4"], Value::from("[IP_1]"));
        assert_eq!(val["network"]["ipv6"], Value::from("[IP_2]"));

        // Rehydration produces JSON semantically identical to the original fixture.
        let Some(session) = out.session else {
            panic!("reversible mode must return a session");
        };
        let restored = rehydrate(&out.text, &session);
        let Ok(orig_val) = serde_json::from_str::<Value>(sample) else {
            panic!("original fixture must parse");
        };
        let Ok(restored_val) = serde_json::from_str::<Value>(&restored.text) else {
            panic!("rehydrated JSON must parse");
        };
        assert_eq!(restored_val, orig_val);
    }

    #[test]
    fn rejects_malformed_json_without_leaking_pii() {
        let Ok(engine) = Engine::with_defaults() else {
            panic!("default engine should initialize");
        };
        let bad = "{\n  \"email\": \"secreto@example.com\",\n  \"broken\": \n}";
        let res = process(
            &engine,
            bad,
            &JsonOptions::default(),
            TransformMode::Reversible,
        );
        assert!(matches!(res, Err(PiiWashError::MalformedJson { .. })));
        if let Err(err) = res {
            let msg = format!("{err}");
            assert!(msg.contains("line"));
            assert!(!msg.contains("secreto@example.com"));
        }
    }
}

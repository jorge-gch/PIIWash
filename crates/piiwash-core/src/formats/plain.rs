//! Plain-text format processor.

use crate::engine::{Engine, TransformMode};
use crate::error::Result;
use crate::formats::FormatOutput;

/// Processes unstructured plain text while preserving exact line endings and Unicode.
///
/// # Errors
/// Propagates span validation errors if any occur.
pub fn process(engine: &Engine, input: &str, mode: TransformMode) -> Result<FormatOutput> {
    let result = engine.anonymize(input, mode)?;
    Ok(FormatOutput {
        text: result.text,
        stats: result.stats,
        session: result.session,
        warnings: Vec::new(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::engine::{IrreversibleStyle, rehydrate};

    #[test]
    fn preserves_crlf_unicode_and_roundtrips_plain_text() {
        let Ok(engine) = Engine::with_defaults() else {
            panic!("default engine should initialize");
        };
        let input = "Línea 1: árbol 🌳 correo ana@example.com\r\nLínea 2: IP 192.0.2.42\r\n";

        let Ok(out) = process(&engine, input, TransformMode::Reversible) else {
            panic!("plain processing should succeed");
        };
        assert_eq!(
            out.text,
            "Línea 1: árbol 🌳 correo [CORREO_1]\r\nLínea 2: IP [IP_1]\r\n"
        );
        let Some(session) = out.session else {
            panic!("reversible mode must yield a session");
        };
        assert_eq!(rehydrate(&out.text, &session).text, input);
    }

    #[test]
    fn handles_empty_and_irreversible_plain_text() {
        let Ok(engine) = Engine::with_defaults() else {
            panic!("default engine should initialize");
        };
        let Ok(empty) = process(&engine, "", TransformMode::Reversible) else {
            panic!("empty input should succeed");
        };
        assert_eq!(empty.text, "");
        assert_eq!(empty.stats.total_replacements, 0);

        let Ok(irrev) = process(
            &engine,
            "Correo: ana@example.com",
            TransformMode::Irreversible {
                style: IrreversibleStyle::CategoryTag,
            },
        ) else {
            panic!("irreversible processing should succeed");
        };
        assert_eq!(irrev.text, "Correo: [CORREO]");
        assert!(irrev.session.is_none());
    }
}

//! Anonymization, irreversible redaction, and single-pass rehydration engine.

use std::collections::BTreeSet;
use std::fmt;
use std::sync::OnceLock;

use regex::Regex;
use serde::{Deserialize, Serialize};

use crate::analyzer::Analyzer;
use crate::error::{PiiWashError, Result};
use crate::session::{AnonymizationStats, EphemeralUniquenessTracker, SessionMap};
use crate::types::{Detection, DetectorConfig, EntityType, TokenLocale};

const TOKEN_PATTERN: &str = r"\[[A-Z][A-Z0-9_]*_\d+\]";

fn token_regex() -> Option<&'static Regex> {
    static RE: OnceLock<Option<Regex>> = OnceLock::new();
    RE.get_or_init(|| Regex::new(TOKEN_PATTERN).ok()).as_ref()
}

/// Scans `text` once for any literal substrings shaped like `[PREFIX_N]` so
/// token generation can avoid collisions in `O(1)` per entity.
pub(crate) fn collect_reserved_tokens(text: &str) -> BTreeSet<String> {
    let mut reserved = BTreeSet::new();
    if !text.contains('[') {
        return reserved;
    }
    if let Some(re) = token_regex() {
        for m in re.find_iter(text) {
            reserved.insert(m.as_str().to_owned());
        }
    }
    reserved
}

/// Placeholder style used when running in irreversible redaction mode.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum IrreversibleStyle {
    /// Replaces each detection with a non-numbered category tag (e.g. `[CORREO]`).
    ///
    /// Omitting sequence numbers avoids leaking co-occurrence/linkability across occurrences.
    #[default]
    CategoryTag,
    /// Replaces every detection with a uniform `[REDACTADO]` marker.
    Redacted,
}

/// Operating mode separating reversible pseudonymization from irreversible redaction.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "mode", rename_all = "snake_case")]
pub enum TransformMode {
    /// Reversible pseudonymization: generates consistent tokens (`[CORREO_1]`)
    /// and populates a [`SessionMap`] enabling later rehydration.
    #[default]
    Reversible,
    /// Irreversible redaction: replaces detected values without creating or
    /// retaining any [`SessionMap`].
    Irreversible {
        /// Placeholder style to emit.
        #[serde(default)]
        style: IrreversibleStyle,
    },
}

/// Output of an anonymization or redaction pass.
pub struct AnonymizeOutput {
    /// Transformed text with detected spans replaced.
    pub text: String,
    /// Detections that were applied to produce `text`.
    pub detections: Vec<Detection>,
    /// Non-sensitive counts and summary metrics.
    pub stats: AnonymizationStats,
    /// Reversible session map (`Some` only in [`TransformMode::Reversible`],
    /// strictly `None` in [`TransformMode::Irreversible`]).
    pub session: Option<SessionMap>,
}

impl fmt::Debug for AnonymizeOutput {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("AnonymizeOutput")
            .field("output_len", &self.text.len())
            .field("detections", &self.detections.len())
            .field("stats", &self.stats)
            .field("has_session", &self.session.is_some())
            .finish()
    }
}

/// Result of a single-pass rehydration pass using a [`SessionMap`].
///
/// Implements a redacted [`fmt::Debug`] so restored PII in `text` is never logged.
pub struct RehydrateReport {
    /// Rehydrated text with known session tokens restored to original values.
    pub text: String,
    /// Total number of token occurrences successfully restored.
    pub replaced_count: usize,
    /// Tokens matching `[PREFIX_N]` in the input that were not found in the session map
    /// (for example, hallucinated or altered by an LLM). Kept untouched in `text`.
    pub unknown_tokens: Vec<String>,
    /// Tokens present in the session map that did not appear in the input text.
    pub unused_session_tokens: Vec<String>,
}

impl fmt::Debug for RehydrateReport {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("RehydrateReport")
            .field("output_len", &self.text.len())
            .field("replaced_count", &self.replaced_count)
            .field("unknown_tokens", &self.unknown_tokens)
            .field("unused_session_tokens", &self.unused_session_tokens)
            .finish()
    }
}

/// High-level PIIWash processing engine combining detection and transformation.
#[derive(Debug)]
pub struct Engine {
    analyzer: Analyzer,
    token_locale: TokenLocale,
}

impl Engine {
    /// Creates an [`Engine`] using the supplied [`DetectorConfig`].
    ///
    /// # Errors
    /// Returns an error if any custom rule in `config` is invalid.
    pub fn new(config: &DetectorConfig) -> Result<Self> {
        Ok(Self {
            analyzer: Analyzer::new(config)?,
            token_locale: config.token_locale,
        })
    }

    /// Creates an [`Engine`] with default built-in detectors enabled.
    ///
    /// # Errors
    /// Propagates any configuration error.
    pub fn with_defaults() -> Result<Self> {
        Self::new(&DetectorConfig::default())
    }

    /// Returns the configured [`TokenLocale`] used for generated token prefixes.
    #[must_use]
    pub const fn token_locale(&self) -> TokenLocale {
        self.token_locale
    }

    /// Runs analysis only (step 1 of the reviewable two-step workflow).
    #[must_use]
    pub fn analyze(&self, text: &str) -> Vec<Detection> {
        self.analyzer.analyze(text)
    }

    /// Runs analysis merged with externally produced detections (e.g. local NER).
    ///
    /// # Errors
    /// Returns [`PiiWashError::InvalidSpan`] if any external span is out of bounds.
    pub fn analyze_with_external(
        &self,
        text: &str,
        external: Vec<Detection>,
    ) -> Result<Vec<Detection>> {
        self.analyzer.analyze_with_external(text, external)
    }

    /// Analyzes and transforms `text` in a single call using a fresh session (when reversible).
    ///
    /// # Errors
    /// Propagates any span validation error.
    pub fn anonymize(&self, text: &str, mode: TransformMode) -> Result<AnonymizeOutput> {
        let detections = self.analyzer.analyze(text);
        apply_detections_with_locale(text, detections, mode, self.token_locale)
    }

    /// Analyzes and transforms `text` reversibly, updating an existing [`SessionMap`]
    /// so token assignments stay consistent across multiple inputs.
    ///
    /// # Errors
    /// Propagates any span validation error.
    pub fn anonymize_into_session(
        &self,
        text: &str,
        session: &mut SessionMap,
    ) -> Result<(String, Vec<Detection>, AnonymizationStats)> {
        let detections = self.analyzer.analyze(text);
        let (output, stats) = apply_reversible_with_session_and_locale(
            text,
            &detections,
            session,
            self.token_locale,
        )?;
        Ok((output, detections, stats))
    }

    /// Processes an input document according to its structured or plain [`crate::formats::InputFormat`].
    ///
    /// # Errors
    /// Returns a sanitized format error (e.g. [`PiiWashError::MalformedCsv`] or
    /// [`PiiWashError::MalformedJson`]) if structured input cannot be parsed.
    pub fn process_format(
        &self,
        input: &str,
        format: crate::formats::InputFormat,
        options: &crate::formats::FormatOptions,
        mode: TransformMode,
    ) -> Result<crate::formats::FormatOutput> {
        crate::formats::process(self, input, format, options, mode)
    }
}

/// Internal per-document mutable state shared across cells/fields/lines by format processors.
pub(crate) enum TransformState {
    Reversible {
        session: SessionMap,
        reserved_tokens: BTreeSet<String>,
        locale: TokenLocale,
    },
    Irreversible {
        style: IrreversibleStyle,
        uniqueness: EphemeralUniquenessTracker,
        locale: TokenLocale,
    },
}

impl TransformState {
    pub(crate) fn new(mode: TransformMode, full_document: &str, locale: TokenLocale) -> Self {
        match mode {
            TransformMode::Reversible => Self::Reversible {
                session: SessionMap::new(),
                reserved_tokens: collect_reserved_tokens(full_document),
                locale,
            },
            TransformMode::Irreversible { style } => Self::Irreversible {
                style,
                uniqueness: EphemeralUniquenessTracker::new(),
                locale,
            },
        }
    }

    /// Transforms a single text fragment (cell, JSON string, or log line) using
    /// pre-scanned `O(1)` collision checking against the full source document.
    pub(crate) fn transform_fragment(
        &mut self,
        engine: &Engine,
        fragment: &str,
        stats: &mut AnonymizationStats,
    ) -> Result<String> {
        if fragment.is_empty() {
            return Ok(String::new());
        }
        let detections = engine.analyze(fragment);
        if detections.is_empty() {
            return Ok(fragment.to_owned());
        }

        validate_detections(fragment, &detections)?;

        let mut out = String::with_capacity(fragment.len());
        let mut cursor = 0usize;

        for det in &detections {
            if let Some(prefix) = fragment.get(cursor..det.span.start) {
                out.push_str(prefix);
            }
            let original = det.span.slice(fragment).ok_or(PiiWashError::InvalidSpan {
                start: det.span.start,
                end: det.span.end,
            })?;

            match self {
                Self::Reversible {
                    session,
                    reserved_tokens,
                    locale,
                } => {
                    let token = session.assign_token_with_reserved(
                        &det.entity_type,
                        original,
                        reserved_tokens,
                        *locale,
                    );
                    out.push_str(&token);
                    stats.record(&det.entity_type, *locale);
                }
                Self::Irreversible {
                    style,
                    uniqueness,
                    locale,
                } => {
                    uniqueness.insert(&det.entity_type, original, *locale);
                    out.push_str(&irreversible_placeholder(&det.entity_type, *style, *locale));
                    stats.record(&det.entity_type, *locale);
                }
            }

            cursor = det.span.end;
        }

        if let Some(tail) = fragment.get(cursor..) {
            out.push_str(tail);
        }

        Ok(out)
    }

    /// Finalizes unique counts into `stats` and returns `Some(SessionMap)` only if reversible.
    pub(crate) fn finish(self, stats: &mut AnonymizationStats) -> Option<SessionMap> {
        match self {
            Self::Reversible { session, .. } => {
                stats.set_unique_count(session.len());
                Some(session)
            }
            Self::Irreversible { uniqueness, .. } => {
                stats.set_unique_count(uniqueness.len());
                None
            }
        }
    }
}

/// Validates that `detections` are strictly sorted, non-overlapping, and valid UTF-8 spans.
fn validate_detections(text: &str, detections: &[Detection]) -> Result<()> {
    let mut prev_end = 0usize;
    for det in detections {
        det.span.validate_for(text)?;
        if det.span.start < prev_end {
            return Err(PiiWashError::InvalidDetectionOrder);
        }
        prev_end = det.span.end;
    }
    Ok(())
}

/// Applies user-approved `detections` to `text` under the chosen [`TransformMode`]
/// using default Spanish token prefixes.
///
/// # Errors
/// Returns [`PiiWashError::InvalidSpan`] or [`PiiWashError::InvalidDetectionOrder`]
/// if `detections` are out of bounds, unsorted, or overlapping.
pub fn apply_detections(
    text: &str,
    detections: Vec<Detection>,
    mode: TransformMode,
) -> Result<AnonymizeOutput> {
    apply_detections_with_locale(text, detections, mode, TokenLocale::Es)
}

/// Locale-aware variant of [`apply_detections`] (step 2 of `analyze -> review -> apply`).
///
/// # Errors
/// Returns [`PiiWashError::InvalidSpan`] or [`PiiWashError::InvalidDetectionOrder`]
/// if `detections` are out of bounds, unsorted, or overlapping.
pub fn apply_detections_with_locale(
    text: &str,
    detections: Vec<Detection>,
    mode: TransformMode,
    locale: TokenLocale,
) -> Result<AnonymizeOutput> {
    match mode {
        TransformMode::Reversible => {
            let mut session = SessionMap::new();
            let (transformed, stats) =
                apply_reversible_with_session_and_locale(text, &detections, &mut session, locale)?;
            Ok(AnonymizeOutput {
                text: transformed,
                detections,
                stats,
                session: Some(session),
            })
        }
        TransformMode::Irreversible { style } => {
            let (transformed, stats) =
                apply_irreversible_with_locale(text, &detections, style, locale)?;
            Ok(AnonymizeOutput {
                text: transformed,
                detections,
                stats,
                session: None,
            })
        }
    }
}

/// Applies `detections` reversibly in a single pass, updating `session` (default Spanish tokens).
///
/// # Errors
/// Returns an error if any detection span is invalid, unsorted, or overlapping.
pub fn apply_reversible_with_session(
    text: &str,
    detections: &[Detection],
    session: &mut SessionMap,
) -> Result<(String, AnonymizationStats)> {
    apply_reversible_with_session_and_locale(text, detections, session, TokenLocale::Es)
}

/// Locale-aware variant of [`apply_reversible_with_session`].
///
/// # Errors
/// Returns an error if any detection span is invalid, unsorted, or overlapping.
pub fn apply_reversible_with_session_and_locale(
    text: &str,
    detections: &[Detection],
    session: &mut SessionMap,
    locale: TokenLocale,
) -> Result<(String, AnonymizationStats)> {
    validate_detections(text, detections)?;

    let reserved_tokens = collect_reserved_tokens(text);
    let mut out = String::with_capacity(text.len());
    let mut stats = AnonymizationStats::default();
    let mut cursor = 0usize;

    for det in detections {
        if let Some(prefix) = text.get(cursor..det.span.start) {
            out.push_str(prefix);
        }
        let original = det.span.slice(text).ok_or(PiiWashError::InvalidSpan {
            start: det.span.start,
            end: det.span.end,
        })?;
        let token = session.assign_token_with_reserved(
            &det.entity_type,
            original,
            &reserved_tokens,
            locale,
        );
        out.push_str(&token);
        stats.record(&det.entity_type, locale);
        cursor = det.span.end;
    }

    if let Some(tail) = text.get(cursor..) {
        out.push_str(tail);
    }

    stats.set_unique_count(session.len());
    Ok((out, stats))
}

/// Applies `detections` irreversibly in a single pass without creating any session map
/// (default Spanish tokens).
///
/// # Errors
/// Returns an error if any detection span is invalid, unsorted, or overlapping.
pub fn apply_irreversible(
    text: &str,
    detections: &[Detection],
    style: IrreversibleStyle,
) -> Result<(String, AnonymizationStats)> {
    apply_irreversible_with_locale(text, detections, style, TokenLocale::Es)
}

/// Locale-aware variant of [`apply_irreversible`].
///
/// # Errors
/// Returns an error if any detection span is invalid, unsorted, or overlapping.
pub fn apply_irreversible_with_locale(
    text: &str,
    detections: &[Detection],
    style: IrreversibleStyle,
    locale: TokenLocale,
) -> Result<(String, AnonymizationStats)> {
    validate_detections(text, detections)?;

    let mut out = String::with_capacity(text.len());
    let mut stats = AnonymizationStats::default();
    let mut uniqueness = EphemeralUniquenessTracker::new();
    let mut cursor = 0usize;

    for det in detections {
        if let Some(prefix) = text.get(cursor..det.span.start) {
            out.push_str(prefix);
        }
        let original = det.span.slice(text).ok_or(PiiWashError::InvalidSpan {
            start: det.span.start,
            end: det.span.end,
        })?;
        uniqueness.insert(&det.entity_type, original, locale);
        out.push_str(&irreversible_placeholder(&det.entity_type, style, locale));
        stats.record(&det.entity_type, locale);
        cursor = det.span.end;
    }

    if let Some(tail) = text.get(cursor..) {
        out.push_str(tail);
    }

    stats.set_unique_count(uniqueness.len());
    Ok((out, stats))
}

fn irreversible_placeholder(
    entity_type: &EntityType,
    style: IrreversibleStyle,
    locale: TokenLocale,
) -> String {
    match style {
        IrreversibleStyle::CategoryTag => format!("[{}]", entity_type.token_prefix_for(locale)),
        IrreversibleStyle::Redacted => match locale {
            TokenLocale::Es => "[REDACTADO]".to_owned(),
            TokenLocale::En => "[REDACTED]".to_owned(),
        },
    }
}

/// Rehydrates `text` in a single pass using `session`.
///
/// Performing a single left-to-right pass guarantees that restored original values
/// are never re-scanned or recursively substituted even if an original value
/// happens to look like another token.
#[must_use]
pub fn rehydrate(text: &str, session: &SessionMap) -> RehydrateReport {
    let Some(re) = token_regex() else {
        return RehydrateReport {
            text: text.to_owned(),
            replaced_count: 0,
            unknown_tokens: Vec::new(),
            unused_session_tokens: session.tokens().map(ToOwned::to_owned).collect(),
        };
    };

    let mut out = String::with_capacity(text.len());
    let mut cursor = 0usize;
    let mut replaced_count = 0usize;
    let mut unknown_set: BTreeSet<&str> = BTreeSet::new();
    let mut seen_session_tokens: BTreeSet<&str> = BTreeSet::new();

    for m in re.find_iter(text) {
        if let Some(before) = text.get(cursor..m.start()) {
            out.push_str(before);
        }
        let token = m.as_str();
        if let Some(original) = session.lookup(token) {
            out.push_str(original);
            replaced_count += 1;
            seen_session_tokens.insert(token);
        } else {
            out.push_str(token);
            unknown_set.insert(token);
        }
        cursor = m.end();
    }

    if let Some(tail) = text.get(cursor..) {
        out.push_str(tail);
    }

    let unused_session_tokens = session
        .tokens()
        .filter(|tok| !seen_session_tokens.contains(tok))
        .map(ToOwned::to_owned)
        .collect();

    RehydrateReport {
        text: out,
        replaced_count,
        unknown_tokens: unknown_set.into_iter().map(ToOwned::to_owned).collect(),
        unused_session_tokens,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::types::CustomRule;

    #[test]
    fn token_regex_compiles() {
        assert!(token_regex().is_some());
    }

    #[test]
    fn reversible_anonymization_and_rehydration_exact_roundtrip() {
        let config = DetectorConfig {
            custom_rules: vec![CustomRule::Literal {
                name: "client".to_owned(),
                entity_type: EntityType::Person,
                term: "Juan Pérez".to_owned(),
                case_sensitive: false,
            }],
            ..DetectorConfig::default()
        };

        let Ok(engine) = Engine::new(&config) else {
            panic!("engine should initialize");
        };

        let input =
            "El cliente Juan Pérez tiene la cédula 1098765432\ny su correo es juan@example.com.";
        let Ok(result) = engine.anonymize(input, TransformMode::Reversible) else {
            panic!("anonymization should succeed");
        };

        assert_eq!(
            result.text,
            "El cliente [PERSONA_1] tiene la cédula [DOCUMENTO_1]\ny su correo es [CORREO_1]."
        );
        assert_eq!(result.stats.total_replacements, 3);
        assert_eq!(result.stats.unique_entities, 3);

        let Some(session) = result.session else {
            panic!("reversible mode must return a session map");
        };

        let restored = rehydrate(&result.text, &session);
        assert_eq!(restored.text, input);
        assert_eq!(restored.replaced_count, 3);
        assert!(restored.unknown_tokens.is_empty());
        assert!(restored.unused_session_tokens.is_empty());
    }

    #[test]
    fn consistent_tokens_on_repeated_pii_in_sample_fixture() {
        let Ok(engine) = Engine::with_defaults() else {
            panic!("default engine should initialize");
        };
        let sample = include_str!("../../../fixtures/sample.txt");

        let Ok(result) = engine.anonymize(sample, TransformMode::Reversible) else {
            panic!("sample anonymization should succeed");
        };

        // Repeated email `ana.torres@example.com` must become `[CORREO_1]` both times.
        assert_eq!(result.text.matches("[CORREO_1]").count(), 2);
        assert!(!result.text.contains("ana.torres@example.com"));
        assert!(!result.text.contains("4111-1111-1111-1111"));
        assert!(!result.text.contains("192.0.2.42"));
        assert!(!result.text.contains("2001:db8::42"));
        assert!(!result.text.contains("1000000123"));

        let Some(session) = result.session else {
            panic!("session must exist");
        };
        let restored = rehydrate(&result.text, &session);
        assert_eq!(restored.text, sample);
    }

    #[test]
    fn collision_with_existing_literal_token_is_preserved_across_roundtrip() {
        let Ok(engine) = Engine::with_defaults() else {
            panic!("default engine should initialize");
        };
        let input = "Literal [CORREO_1] ya estaba aquí; correo real: ana@example.com.";
        let Ok(result) = engine.anonymize(input, TransformMode::Reversible) else {
            panic!("anonymization should succeed");
        };

        assert_eq!(
            result.text,
            "Literal [CORREO_1] ya estaba aquí; correo real: [CORREO_2]."
        );
        let Some(session) = result.session else {
            panic!("session must exist");
        };
        let restored = rehydrate(&result.text, &session);
        assert_eq!(restored.text, input);
        assert_eq!(restored.replaced_count, 1);
        assert_eq!(restored.unknown_tokens, vec!["[CORREO_1]".to_owned()]);
    }

    #[test]
    fn single_pass_rehydration_prevents_chained_substitution() {
        let mut session = SessionMap::new();
        // Pathological original value containing another valid session token.
        let t1 = session.assign_token(&EntityType::Custom("NOTA".to_owned()), "[CORREO_1]", "");
        let t2 = session.assign_token(&EntityType::Email, "real@example.com", "");
        assert_eq!(t1, "[NOTA_1]");
        assert_eq!(t2, "[CORREO_1]");

        let llm_reply = "Campo A: [NOTA_1], Campo B: [CORREO_1]";
        let restored = rehydrate(llm_reply, &session);
        // [NOTA_1] must become literal "[CORREO_1]" and NOT be recursively expanded to "real@example.com".
        assert_eq!(
            restored.text,
            "Campo A: [CORREO_1], Campo B: real@example.com"
        );
        assert_eq!(restored.replaced_count, 2);
    }

    #[test]
    fn reports_unknown_and_unused_tokens_in_llm_response() {
        let Ok(engine) = Engine::with_defaults() else {
            panic!("default engine should initialize");
        };
        let input = "Correos: ana@example.com y luis@example.org";
        let Ok(result) = engine.anonymize(input, TransformMode::Reversible) else {
            panic!("anonymization should succeed");
        };
        let Some(session) = result.session else {
            panic!("session must exist");
        };

        // Simulated LLM reply drops [CORREO_2] and hallucinates [PERSONA_9].
        let llm_reply = "Contacta a [CORREO_1] y a [PERSONA_9].";
        let restored = rehydrate(llm_reply, &session);

        assert_eq!(restored.text, "Contacta a ana@example.com y a [PERSONA_9].");
        assert_eq!(restored.replaced_count, 1);
        assert_eq!(restored.unknown_tokens, vec!["[PERSONA_9]".to_owned()]);
        assert_eq!(
            restored.unused_session_tokens,
            vec!["[CORREO_2]".to_owned()]
        );
    }

    #[test]
    fn irreversible_mode_returns_no_session_and_non_correlating_tags() {
        let Ok(engine) = Engine::with_defaults() else {
            panic!("default engine should initialize");
        };
        let input = "De ana@example.com para luis@example.org (copia: ana@example.com).";

        let Ok(cat_res) = engine.anonymize(
            input,
            TransformMode::Irreversible {
                style: IrreversibleStyle::CategoryTag,
            },
        ) else {
            panic!("irreversible anonymization should succeed");
        };
        assert_eq!(cat_res.text, "De [CORREO] para [CORREO] (copia: [CORREO]).");
        assert!(cat_res.session.is_none());
        assert_eq!(cat_res.stats.total_replacements, 3);
        assert_eq!(cat_res.stats.unique_entities, 2);

        let Ok(red_res) = engine.anonymize(
            input,
            TransformMode::Irreversible {
                style: IrreversibleStyle::Redacted,
            },
        ) else {
            panic!("redacted mode should succeed");
        };
        assert_eq!(
            red_res.text,
            "De [REDACTADO] para [REDACTADO] (copia: [REDACTADO])."
        );
        assert!(red_res.session.is_none());
    }

    #[test]
    fn english_token_locale_generates_english_tokens_and_redacted_marker() {
        let config = DetectorConfig {
            token_locale: TokenLocale::En,
            custom_rules: vec![CustomRule::Literal {
                name: "client_en".to_owned(),
                entity_type: EntityType::Person,
                term: "Jane Doe".to_owned(),
                case_sensitive: false,
            }],
            ..DetectorConfig::default()
        };
        let Ok(engine) = Engine::new(&config) else {
            panic!("engine should initialize");
        };

        let input = "Client Jane Doe (ID 1098765432) email jane@example.com";
        let Ok(rev) = engine.anonymize(input, TransformMode::Reversible) else {
            panic!("english reversible anonymize should succeed");
        };
        assert_eq!(
            rev.text,
            "Client [PERSON_1] (ID 1098765432) email [EMAIL_1]"
        );
        let Some(session) = rev.session else {
            panic!("session must exist");
        };
        assert_eq!(rehydrate(&rev.text, &session).text, input);

        let Ok(irrev) = engine.anonymize(
            input,
            TransformMode::Irreversible {
                style: IrreversibleStyle::Redacted,
            },
        ) else {
            panic!("english irreversible anonymize should succeed");
        };
        assert_eq!(
            irrev.text,
            "Client [REDACTED] (ID 1098765432) email [REDACTED]"
        );
    }

    #[test]
    fn rehydrate_report_debug_redacts_restored_text() {
        let mut session = SessionMap::new();
        session.assign_token(&EntityType::Email, "privado@example.com", "");
        let report = rehydrate("Hola [CORREO_1]", &session);
        let debug_str = format!("{report:?}");
        assert!(!debug_str.contains("privado@example.com"));
        assert!(debug_str.contains("replaced_count: 1"));
    }
}

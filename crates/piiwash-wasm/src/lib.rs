//! WebAssembly adapter layer for `piiwash-core`.
//!
//! Keeps the active reversible [`SessionMap`] inside WASM linear memory so raw
//! original values do not need to be passed back and forth to JavaScript in clear.
//! Exported/imported session maps always use authenticated Argon2id + XChaCha20-Poly1305
//! encryption interoperable with `piiwash-cli`.

mod utf16;

use piiwash_core::{
    AnonymizationStats, Confidence, Detection, DetectorConfig, Engine, EntityType, FormatOptions,
    InputFormat, RulePack, SessionMap, Span, TokenLocale, TransformMode,
    apply_detections_with_locale, decrypt_session, encrypt_session, rehydrate,
};
use serde::{Deserialize, Serialize};
use wasm_bindgen::prelude::*;
use zeroize::Zeroizing;

use crate::utf16::{Utf16Mapper, map_utf16_offsets_to_utf8};

/// Detection payload exposed to TypeScript with both UTF-8 and UTF-16 offsets.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WasmDetection {
    /// Stable 0-based index within the analysis batch for UI selection toggles.
    pub id: usize,
    /// Detected entity category.
    pub entity_type: EntityType,
    /// Human-readable token prefix (e.g. `CORREO`, `DOCUMENTO`, `TARJETA`).
    pub category: String,
    /// Inclusive UTF-8 byte offset.
    pub start_utf8: usize,
    /// Exclusive UTF-8 byte offset.
    pub end_utf8: usize,
    /// Inclusive UTF-16 code unit offset (safe for JS `String.prototype.slice`).
    pub start_utf16: usize,
    /// Exclusive UTF-16 code unit offset (safe for JS `String.prototype.slice`).
    pub end_utf16: usize,
    /// Confidence assigned by the detector.
    pub confidence: Confidence,
    /// Stable detector identifier.
    pub detector_id: String,
}

/// Externally produced detection (e.g., from a local ONNX Runtime Web NER worker)
/// using JavaScript UTF-16 code unit offsets.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ExternalWasmDetection {
    /// Detected entity category (typically `Person`, `Organization`, or `Location`).
    pub entity_type: EntityType,
    /// Inclusive UTF-16 code unit offset in the source text.
    pub start_utf16: usize,
    /// Exclusive UTF-16 code unit offset in the source text.
    pub end_utf16: usize,
    /// Confidence mapped from model score.
    pub confidence: Confidence,
    /// Stable identifier of the external detector (e.g. `"ner.onnx"`).
    pub detector_id: String,
}

/// Result returned to JavaScript after anonymizing or redacting text/files.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WasmTransformResult {
    /// Transformed output preserving input format structure.
    pub text: String,
    /// Non-sensitive replacement counts.
    pub stats: AnonymizationStats,
    /// Non-sensitive structural warnings (e.g. malformed JSON log line fallback).
    pub warnings: Vec<String>,
    /// Whether an active reversible session map is currently held in WASM memory.
    pub has_session: bool,
    /// Number of unique entity mappings held in the active session (0 when irreversible).
    pub session_entry_count: usize,
}

/// Result returned to JavaScript after single-pass rehydration.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WasmRehydrateResult {
    /// Rehydrated text with known session tokens restored.
    pub text: String,
    /// Number of token replacements performed.
    pub replaced_count: usize,
    /// Tokens matching `[PREFIX_N]` that were not found in the active session.
    pub unknown_tokens: Vec<String>,
    /// Tokens present in the active session that did not appear in the input text.
    pub unused_session_tokens: Vec<String>,
}

/// Parsed and merged team rule pack metadata + resulting [`DetectorConfig`] returned to JS.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WasmRulePackResult {
    /// Format identifier (e.g. `"piiwash-rules-v1"`).
    pub format: String,
    /// Human-readable rule pack name.
    pub name: String,
    /// Optional human-readable description.
    pub description: Option<String>,
    /// Number of custom rules defined inside the imported pack.
    pub pack_rule_count: usize,
    /// Resulting validated [`DetectorConfig`] after applying the pack onto the base config.
    pub config: DetectorConfig,
}

/// Returns the core engine semantic version exposed through the WASM adapter.
#[wasm_bindgen]
#[must_use]
pub fn core_version() -> String {
    piiwash_core::version().to_owned()
}

/// Parses and validates a `.piiwash-rules.json` Team Rule Pack and merges it onto `base_config_js`.
///
/// # Errors
/// Returns a sanitized JS string error if the rule pack fails format, size, or regex validation.
#[wasm_bindgen]
pub fn parse_rule_pack(json: &str, base_config_js: JsValue) -> Result<JsValue, JsValue> {
    let base = parse_detector_config(base_config_js)?;
    let result = parse_rule_pack_internal(json, base).map_err(js_err)?;
    serde_wasm_bindgen::to_value(&result).map_err(|_| js_err("failed to serialize rule pack"))
}

/// Validates and serializes a [`DetectorConfig`] into a portable `.piiwash-rules.json` document.
///
/// # Errors
/// Returns a sanitized JS string error if metadata or custom rules fail validation.
#[wasm_bindgen]
pub fn export_rule_pack(
    name: &str,
    description: Option<String>,
    config_js: JsValue,
) -> Result<String, JsValue> {
    let config = parse_detector_config(config_js)?;
    export_rule_pack_internal(name, description, &config).map_err(js_err)
}

/// Stateful WASM controller holding the active reversible [`SessionMap`] in WASM memory.
#[wasm_bindgen]
pub struct PiiWashSession {
    session: Option<SessionMap>,
}

impl Default for PiiWashSession {
    fn default() -> Self {
        Self::new()
    }
}

#[wasm_bindgen]
impl PiiWashSession {
    /// Creates an empty [`PiiWashSession`].
    #[wasm_bindgen(constructor)]
    #[must_use]
    pub fn new() -> Self {
        Self { session: None }
    }

    /// Returns `true` if a reversible session map is currently loaded in WASM memory.
    #[must_use]
    pub fn has_active_session(&self) -> bool {
        self.session.as_ref().is_some_and(|s| !s.is_empty())
    }

    /// Returns the number of unique entity mappings currently held in memory.
    #[must_use]
    pub fn session_entry_count(&self) -> usize {
        self.session.as_ref().map_or(0, SessionMap::len)
    }

    /// Drops and zeroizes the active session map from WASM memory.
    pub fn clear_session(&mut self) {
        self.session = None;
    }

    /// Analyzes plain text and returns reviewable detections with UTF-16 offsets.
    ///
    /// # Errors
    /// Returns a sanitized error string if `config_js` is invalid.
    pub fn analyze(&self, text: &str, config_js: JsValue) -> Result<JsValue, JsValue> {
        let config = parse_detector_config(config_js)?;
        let detections = analyze_internal(text, &config).map_err(js_err)?;
        serde_wasm_bindgen::to_value(&detections).map_err(|e| js_err(e.to_string()))
    }

    /// Analyzes plain text and merges externally produced UTF-16 detections (such as
    /// local ONNX Runtime Web NER predictions) through the core overlap-resolution pipeline.
    ///
    /// # Errors
    /// Returns a sanitized error string if `config_js`, `external_js`, or any UTF-16 span is invalid.
    pub fn analyze_with_external(
        &self,
        text: &str,
        config_js: JsValue,
        external_js: JsValue,
    ) -> Result<JsValue, JsValue> {
        let config = parse_detector_config(config_js)?;
        let external: Vec<ExternalWasmDetection> =
            if external_js.is_undefined() || external_js.is_null() {
                Vec::new()
            } else {
                serde_wasm_bindgen::from_value(external_js)
                    .map_err(|_| js_err("invalid external detections payload"))?
            };
        let detections = analyze_with_external_internal(text, &config, external).map_err(js_err)?;
        serde_wasm_bindgen::to_value(&detections).map_err(|e| js_err(e.to_string()))
    }

    /// Applies user-reviewed detections to plain text (step 2 of `analyze -> review -> apply`).
    ///
    /// # Errors
    /// Returns a sanitized error string if inputs or spans are invalid.
    pub fn apply_reviewed(
        &mut self,
        text: &str,
        approved_js: JsValue,
        mode_js: JsValue,
        locale_js: JsValue,
    ) -> Result<JsValue, JsValue> {
        let approved: Vec<WasmDetection> = serde_wasm_bindgen::from_value(approved_js)
            .map_err(|_| js_err("invalid approved detections payload"))?;
        let mode = parse_transform_mode(mode_js)?;
        let locale = parse_token_locale(locale_js)?;
        let result = self
            .apply_reviewed_internal(text, approved, mode, locale)
            .map_err(js_err)?;
        serde_wasm_bindgen::to_value(&result).map_err(|e| js_err(e.to_string()))
    }

    /// Processes plain text, CSV, JSON, or logs using the exact same `piiwash-core`
    /// format pipeline as `piiwash-cli`.
    ///
    /// # Errors
    /// Returns a sanitized error string if format parsing or configuration fails.
    pub fn process_format(
        &mut self,
        text: &str,
        format: &str,
        options_js: JsValue,
        config_js: JsValue,
        mode_js: JsValue,
    ) -> Result<JsValue, JsValue> {
        let parsed_format = parse_format(format).map_err(js_err)?;
        let options = parse_format_options(options_js)?;
        let config = parse_detector_config(config_js)?;
        let mode = parse_transform_mode(mode_js)?;

        let result = self
            .process_format_internal(text, parsed_format, &options, &config, mode)
            .map_err(js_err)?;
        serde_wasm_bindgen::to_value(&result).map_err(|e| js_err(e.to_string()))
    }

    /// Rehydrates tokenized text (such as an LLM response) using the active session map.
    ///
    /// # Errors
    /// Returns an error if no reversible session map is currently active.
    pub fn rehydrate(&self, text: &str) -> Result<JsValue, JsValue> {
        let result = self.rehydrate_internal(text).map_err(js_err)?;
        serde_wasm_bindgen::to_value(&result).map_err(|e| js_err(e.to_string()))
    }

    /// Encrypts the active session map into a portable `.piiwash.enc` JSON string
    /// (Argon2id + XChaCha20-Poly1305) interoperable with `piiwash-cli`.
    ///
    /// # Errors
    /// Returns a sanitized error if no session is active, passphrase is empty, or encryption fails.
    pub fn export_encrypted_session(&self, passphrase: String) -> Result<String, JsValue> {
        let passphrase = Zeroizing::new(passphrase);
        self.export_encrypted_internal(&passphrase).map_err(js_err)
    }

    /// Decrypts a `.piiwash.enc` JSON envelope and loads the session map into WASM memory,
    /// returning the number of restored entries.
    ///
    /// # Errors
    /// Returns a sanitized error if the passphrase is wrong or the envelope is invalid/tampered.
    pub fn import_encrypted_session(
        &mut self,
        envelope_json: &str,
        passphrase: String,
    ) -> Result<usize, JsValue> {
        let passphrase = Zeroizing::new(passphrase);
        self.import_encrypted_internal(envelope_json, &passphrase)
            .map_err(js_err)
    }
}

// Pure Rust internal methods so all adapter logic is unit-testable natively without a browser.
impl PiiWashSession {
    fn apply_reviewed_internal(
        &mut self,
        text: &str,
        approved: Vec<WasmDetection>,
        mode: TransformMode,
        locale: TokenLocale,
    ) -> Result<WasmTransformResult, String> {
        let mut core_detections: Vec<Detection> = approved
            .into_iter()
            .map(|d| {
                Detection::new(
                    d.entity_type,
                    Span {
                        start: d.start_utf8,
                        end: d.end_utf8,
                    },
                    d.confidence,
                    d.detector_id,
                )
            })
            .collect();
        core_detections.sort_by_key(|d| d.span.start);

        let output = apply_detections_with_locale(text, core_detections, mode, locale)
            .map_err(|e| e.to_string())?;
        self.session = output.session;

        Ok(WasmTransformResult {
            text: output.text,
            stats: output.stats,
            warnings: Vec::new(),
            has_session: self.has_active_session(),
            session_entry_count: self.session_entry_count(),
        })
    }

    fn process_format_internal(
        &mut self,
        text: &str,
        format: InputFormat,
        options: &FormatOptions,
        config: &DetectorConfig,
        mode: TransformMode,
    ) -> Result<WasmTransformResult, String> {
        let engine = Engine::new(config).map_err(|e| e.to_string())?;
        let output = engine
            .process_format(text, format, options, mode)
            .map_err(|e| e.to_string())?;

        self.session = output.session;

        Ok(WasmTransformResult {
            text: output.text,
            stats: output.stats,
            warnings: output.warnings,
            has_session: self.has_active_session(),
            session_entry_count: self.session_entry_count(),
        })
    }

    fn rehydrate_internal(&self, text: &str) -> Result<WasmRehydrateResult, String> {
        let Some(session) = &self.session else {
            return Err("no active reversible session map loaded".to_owned());
        };
        let report = rehydrate(text, session);
        Ok(WasmRehydrateResult {
            text: report.text,
            replaced_count: report.replaced_count,
            unknown_tokens: report.unknown_tokens,
            unused_session_tokens: report.unused_session_tokens,
        })
    }

    fn export_encrypted_internal(&self, passphrase: &str) -> Result<String, String> {
        let Some(session) = &self.session else {
            return Err("no active reversible session map to export".to_owned());
        };
        encrypt_session(session, passphrase).map_err(|e| e.to_string())
    }

    fn import_encrypted_internal(
        &mut self,
        envelope_json: &str,
        passphrase: &str,
    ) -> Result<usize, String> {
        let restored = decrypt_session(envelope_json, passphrase).map_err(|e| e.to_string())?;
        let count = restored.len();
        self.session = Some(restored);
        Ok(count)
    }
}

fn map_detections_to_wasm(
    text: &str,
    detections: Vec<Detection>,
    locale: TokenLocale,
) -> Vec<WasmDetection> {
    let mut mapper = Utf16Mapper::new(text);
    let mut out = Vec::with_capacity(detections.len());

    for (id, det) in detections.into_iter().enumerate() {
        let start_utf16 = mapper.utf8_to_utf16(det.span.start);
        let end_utf16 = mapper.utf8_to_utf16(det.span.end);
        let category = det.entity_type.token_prefix_for(locale).into_owned();
        out.push(WasmDetection {
            id,
            entity_type: det.entity_type,
            category,
            start_utf8: det.span.start,
            end_utf8: det.span.end,
            start_utf16,
            end_utf16,
            confidence: det.confidence,
            detector_id: det.detector_id,
        });
    }

    out
}

fn analyze_internal(text: &str, config: &DetectorConfig) -> Result<Vec<WasmDetection>, String> {
    let engine = Engine::new(config).map_err(|e| e.to_string())?;
    let detections = engine.analyze(text);
    Ok(map_detections_to_wasm(
        text,
        detections,
        config.token_locale,
    ))
}

fn analyze_with_external_internal(
    text: &str,
    config: &DetectorConfig,
    external: Vec<ExternalWasmDetection>,
) -> Result<Vec<WasmDetection>, String> {
    let engine = Engine::new(config).map_err(|e| e.to_string())?;
    let mut offsets = Vec::with_capacity(external.len() * 2);
    for ext in &external {
        offsets.push(ext.start_utf16);
        offsets.push(ext.end_utf16);
    }
    let Some(offset_map) = map_utf16_offsets_to_utf8(text, &offsets) else {
        return Err("invalid external detection UTF-16 offset".to_owned());
    };

    let mut core_external = Vec::with_capacity(external.len());
    for ext in external {
        let Some(&start_utf8) = offset_map.get(&ext.start_utf16) else {
            return Err("invalid external detection start UTF-16 offset".to_owned());
        };
        let Some(&end_utf8) = offset_map.get(&ext.end_utf16) else {
            return Err("invalid external detection end UTF-16 offset".to_owned());
        };
        let span = Span::new(start_utf8, end_utf8).map_err(|e| e.to_string())?;
        core_external.push(Detection::new(
            ext.entity_type,
            span,
            ext.confidence,
            ext.detector_id,
        ));
    }

    let merged = engine
        .analyze_with_external(text, core_external)
        .map_err(|e| e.to_string())?;
    Ok(map_detections_to_wasm(text, merged, config.token_locale))
}

fn parse_format(format: &str) -> Result<InputFormat, String> {
    match format.trim().to_ascii_lowercase().as_str() {
        "plain" | "txt" | "text" => Ok(InputFormat::Plain),
        "csv" | "tsv" => Ok(InputFormat::Csv),
        "json" => Ok(InputFormat::Json),
        "log" | "jsonl" | "ndjson" => Ok(InputFormat::Log),
        _ => Err("unsupported input format".to_owned()),
    }
}

fn parse_detector_config(val: JsValue) -> Result<DetectorConfig, JsValue> {
    if val.is_undefined() || val.is_null() {
        return Ok(DetectorConfig::default());
    }
    serde_wasm_bindgen::from_value(val).map_err(|_| js_err("invalid detector configuration"))
}

fn parse_format_options(val: JsValue) -> Result<FormatOptions, JsValue> {
    if val.is_undefined() || val.is_null() {
        return Ok(FormatOptions::default());
    }
    serde_wasm_bindgen::from_value(val).map_err(|_| js_err("invalid format options"))
}

fn parse_transform_mode(val: JsValue) -> Result<TransformMode, JsValue> {
    if val.is_undefined() || val.is_null() {
        return Ok(TransformMode::Reversible);
    }
    serde_wasm_bindgen::from_value(val).map_err(|_| js_err("invalid transform mode"))
}

fn parse_token_locale(val: JsValue) -> Result<TokenLocale, JsValue> {
    if val.is_undefined() || val.is_null() {
        return Ok(TokenLocale::Es);
    }
    serde_wasm_bindgen::from_value(val).map_err(|_| js_err("invalid token locale"))
}

fn parse_rule_pack_internal(
    json: &str,
    mut base: DetectorConfig,
) -> Result<WasmRulePackResult, String> {
    let pack = RulePack::from_json_str(json).map_err(|e| e.to_string())?;
    let pack_rule_count = pack.detectors.custom_rules.len();
    pack.apply_to(&mut base);
    // Validate the resulting merged configuration too.
    let _ = Engine::new(&base).map_err(|e| e.to_string())?;
    Ok(WasmRulePackResult {
        format: pack.format,
        name: pack.name,
        description: pack.description,
        pack_rule_count,
        config: base,
    })
}

fn export_rule_pack_internal(
    name: &str,
    description: Option<String>,
    config: &DetectorConfig,
) -> Result<String, String> {
    let pack =
        RulePack::from_detector_config(name, description, config).map_err(|e| e.to_string())?;
    pack.to_json_pretty().map_err(|e| e.to_string())
}

fn js_err(message: impl Into<String>) -> JsValue {
    JsValue::from_str(&message.into())
}

#[cfg(test)]
mod tests {
    use piiwash_core::{CustomRule, IrreversibleStyle};

    use super::*;

    #[test]
    fn exposes_core_version() {
        assert_eq!(core_version(), piiwash_core::version());
    }

    #[test]
    fn analyze_and_apply_reviewed_supports_dropping_false_positives_and_rehydrating() {
        let cfg = DetectorConfig {
            custom_rules: vec![CustomRule::Literal {
                name: "cliente".to_owned(),
                entity_type: EntityType::Person,
                term: "Juan Pérez".to_owned(),
                case_sensitive: false,
            }],
            ..DetectorConfig::default()
        };

        let text = "José y Juan Pérez: cédula 1098765432, correo juan@example.com, IP 192.0.2.42";
        let Ok(detections) = analyze_internal(text, &cfg) else {
            panic!("analyze_internal should succeed");
        };
        assert_eq!(detections.len(), 4);

        // Drop the IP detection (simulating user unchecking it in UI review).
        let approved: Vec<WasmDetection> = detections
            .into_iter()
            .filter(|d| d.entity_type != EntityType::IpAddress)
            .collect();

        let mut session = PiiWashSession::new();
        let Ok(res) = session.apply_reviewed_internal(
            text,
            approved,
            TransformMode::Reversible,
            TokenLocale::Es,
        ) else {
            panic!("apply_reviewed_internal should succeed");
        };

        assert_eq!(
            res.text,
            "José y [PERSONA_1]: cédula [DOCUMENTO_1], correo [CORREO_1], IP 192.0.2.42"
        );
        assert!(res.has_session);
        assert_eq!(res.session_entry_count, 3);

        let Ok(rehydrated) = session.rehydrate_internal(&res.text) else {
            panic!("rehydrate_internal should succeed");
        };
        assert_eq!(rehydrated.text, text);
        assert_eq!(rehydrated.replaced_count, 3);
    }

    #[test]
    fn process_format_irreversible_clears_active_session() {
        let mut session = PiiWashSession::new();
        let cfg = DetectorConfig::default();
        let opts = FormatOptions::default();

        let Ok(rev) = session.process_format_internal(
            "correo: ana@example.com",
            InputFormat::Plain,
            &opts,
            &cfg,
            TransformMode::Reversible,
        ) else {
            panic!("reversible process should succeed");
        };
        assert!(rev.has_session);

        let Ok(irrev) = session.process_format_internal(
            "correo: ana@example.com",
            InputFormat::Plain,
            &opts,
            &cfg,
            TransformMode::Irreversible {
                style: IrreversibleStyle::CategoryTag,
            },
        ) else {
            panic!("irreversible process should succeed");
        };
        assert!(!irrev.has_session);
        assert_eq!(irrev.session_entry_count, 0);
        assert!(session.rehydrate_internal(&irrev.text).is_err());
    }

    #[test]
    fn analyze_with_external_merges_ner_entities_respects_priority_and_rejects_bad_utf16() {
        let cfg = DetectorConfig::default();
        let text = "🌳 María Gómez trabaja en Acme Corp en Bogotá (maria@example.com).";

        let find_utf16 = |needle: &str| -> (usize, usize) {
            let Some(byte_start) = text.find(needle) else {
                panic!("needle missing in test string");
            };
            let start = text[..byte_start].encode_utf16().count();
            let end = start + needle.encode_utf16().count();
            (start, end)
        };

        let (p_s, p_e) = find_utf16("María Gómez");
        let (o_s, o_e) = find_utf16("Acme Corp");
        let (l_s, l_e) = find_utf16("Bogotá");
        // Deliberately emit an overlapping external Organization over the built-in Email to
        // verify deterministic precedence (`Email` priority 90 > `Organization` priority 74).
        let (e_s, e_e) = find_utf16("maria@example.com");

        let external = vec![
            ExternalWasmDetection {
                entity_type: EntityType::Person,
                start_utf16: p_s,
                end_utf16: p_e,
                confidence: Confidence::High,
                detector_id: "ner.onnx".to_owned(),
            },
            ExternalWasmDetection {
                entity_type: EntityType::Organization,
                start_utf16: o_s,
                end_utf16: o_e,
                confidence: Confidence::Medium,
                detector_id: "ner.onnx".to_owned(),
            },
            ExternalWasmDetection {
                entity_type: EntityType::Location,
                start_utf16: l_s,
                end_utf16: l_e,
                confidence: Confidence::Medium,
                detector_id: "ner.onnx".to_owned(),
            },
            ExternalWasmDetection {
                entity_type: EntityType::Organization,
                start_utf16: e_s,
                end_utf16: e_e,
                confidence: Confidence::High,
                detector_id: "ner.onnx".to_owned(),
            },
        ];

        let Ok(merged) = analyze_with_external_internal(text, &cfg, external) else {
            panic!("valid external detections should merge cleanly");
        };

        let categories: Vec<&str> = merged.iter().map(|d| d.category.as_str()).collect();
        assert_eq!(
            categories,
            vec!["PERSONA", "ORGANIZACION", "UBICACION", "CORREO"]
        );

        // Apply and rehydrate roundtrip using merged detections (in both ES and EN).
        let mut session = PiiWashSession::new();
        let Ok(washed) = session.apply_reviewed_internal(
            text,
            merged.clone(),
            TransformMode::Reversible,
            TokenLocale::Es,
        ) else {
            panic!("apply_reviewed_internal should succeed");
        };
        assert_eq!(
            washed.text,
            "🌳 [PERSONA_1] trabaja en [ORGANIZACION_1] en [UBICACION_1] ([CORREO_1])."
        );
        let Ok(restored) = session.rehydrate_internal(&washed.text) else {
            panic!("rehydrate should succeed");
        };
        assert_eq!(restored.text, text);

        let Ok(washed_en) = session.apply_reviewed_internal(
            text,
            merged,
            TransformMode::Reversible,
            TokenLocale::En,
        ) else {
            panic!("english apply_reviewed_internal should succeed");
        };
        assert_eq!(
            washed_en.text,
            "🌳 [PERSON_1] trabaja en [ORGANIZATION_1] en [LOCATION_1] ([EMAIL_1])."
        );
        let Ok(restored_en) = session.rehydrate_internal(&washed_en.text) else {
            panic!("english rehydrate should succeed");
        };
        assert_eq!(restored_en.text, text);

        // Mid-surrogate offset inside leading emoji '🌳' (UTF-16 index 1) must error cleanly.
        let bad = vec![ExternalWasmDetection {
            entity_type: EntityType::Person,
            start_utf16: 1,
            end_utf16: 5,
            confidence: Confidence::Low,
            detector_id: "ner.onnx".to_owned(),
        }];
        assert!(analyze_with_external_internal(text, &cfg, bad).is_err());
    }

    #[test]
    fn rule_pack_parse_and_export_round_trip() {
        let fixture = include_str!("../../../fixtures/rule-packs/support-team.piiwash-rules.json");
        let Ok(parsed) = parse_rule_pack_internal(fixture, DetectorConfig::default()) else {
            panic!("fixture rule pack should parse");
        };
        assert_eq!(parsed.format, "piiwash-rules-v1");
        assert_eq!(parsed.pack_rule_count, 3);
        assert_eq!(parsed.config.token_locale, TokenLocale::En);

        let Ok(exported) = export_rule_pack_internal(
            "Re-exported Pack",
            Some("Synthetic test".to_owned()),
            &parsed.config,
        ) else {
            panic!("export should succeed");
        };
        let Ok(reparsed) = parse_rule_pack_internal(&exported, DetectorConfig::default()) else {
            panic!("re-exported pack should parse");
        };
        assert_eq!(reparsed.config, parsed.config);
        assert!(
            parse_rule_pack_internal(r#"{"format":"bad"}"#, DetectorConfig::default()).is_err()
        );
    }
}

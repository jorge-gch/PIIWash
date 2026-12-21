//! Portable Team Rule Packs (`.piiwash-rules.json`).
//!
//! A rule pack is a versioned, auditable JSON document (`piiwash-rules-v1`) that
//! lets teams share built-in detector policies, literal terms, and linear-time
//! custom regex rules identically across the CLI, Web App, and Browser Extension.

use serde::{Deserialize, Serialize};

use crate::detector::custom::CustomRuleDetector;
use crate::error::{PiiWashError, Result};
use crate::types::{CustomRule, DetectorConfig, TokenLocale};

/// Canonical format identifier for v1 team rule packs.
pub const RULE_PACK_FORMAT_V1: &str = "piiwash-rules-v1";

/// Maximum accepted JSON payload size for a single rule pack (512 KiB).
pub const MAX_RULE_PACK_BYTES: usize = 512 * 1024;

/// Maximum number of custom rules allowed in a single rule pack.
pub const MAX_CUSTOM_RULES_PER_PACK: usize = 256;

/// Maximum UTF-8 byte length for a rule pack name or individual rule identifier.
const MAX_NAME_BYTES: usize = 128;

/// Maximum UTF-8 byte length for a rule pack description.
const MAX_DESCRIPTION_BYTES: usize = 1024;

/// Maximum UTF-8 byte length for a single literal term or regex pattern.
const MAX_RULE_BODY_BYTES: usize = 4 * 1024;

/// Detector overrides and custom rules carried by a [`RulePack`].
///
/// Built-in toggles and `token_locale` are optional so rule packs can either act as
/// complete standalone presets or compose cleanly on top of another base configuration.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RulePackDetectors {
    /// Override email detector (`Some(true/false)`), or leave inherited (`None`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub email: Option<bool>,
    /// Override phone detector (`Some(true/false)`), or leave inherited (`None`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub phone: Option<bool>,
    /// Override identity document detector (`Some(true/false)`), or leave inherited (`None`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub document_id: Option<bool>,
    /// Override credit card detector (`Some(true/false)`), or leave inherited (`None`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub credit_card: Option<bool>,
    /// Override IP address detector (`Some(true/false)`), or leave inherited (`None`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ip_address: Option<bool>,
    /// Override structured token prefix language (`es` or `en`), or leave inherited (`None`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub token_locale: Option<TokenLocale>,
    /// Custom literal terms and linear-time regex rules appended to the active configuration.
    #[serde(default)]
    pub custom_rules: Vec<CustomRule>,
}

/// Versioned, portable team rule pack (`.piiwash-rules.json`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RulePack {
    /// Must equal [`RULE_PACK_FORMAT_V1`] (`"piiwash-rules-v1"`).
    pub format: String,
    /// Human-readable pack name (e.g. `"Support Team Standard"`).
    pub name: String,
    /// Optional human-readable description of the policy scope.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    /// Detector toggles, optional token locale, and custom rules.
    #[serde(default)]
    pub detectors: RulePackDetectors,
}

impl RulePack {
    /// Builds a validated [`RulePack`] from an active [`DetectorConfig`].
    ///
    /// # Errors
    /// Returns [`PiiWashError::InvalidRulePack`] or [`PiiWashError::InvalidCustomPattern`]
    /// if metadata or custom rules violate safety limits.
    pub fn from_detector_config(
        name: impl Into<String>,
        description: Option<String>,
        config: &DetectorConfig,
    ) -> Result<Self> {
        let pack = Self {
            format: RULE_PACK_FORMAT_V1.to_owned(),
            name: name.into(),
            description: description.and_then(|d| {
                let trimmed = d.trim().to_owned();
                if trimmed.is_empty() {
                    None
                } else {
                    Some(trimmed)
                }
            }),
            detectors: RulePackDetectors {
                email: Some(config.email),
                phone: Some(config.phone),
                document_id: Some(config.document_id),
                credit_card: Some(config.credit_card),
                ip_address: Some(config.ip_address),
                token_locale: Some(config.token_locale),
                custom_rules: config.custom_rules.clone(),
            },
        };
        pack.validate()?;
        Ok(pack)
    }

    /// Parses and validates a `.piiwash-rules.json` document from a UTF-8 string.
    ///
    /// # Errors
    /// Returns [`PiiWashError::InvalidRulePack`] if the JSON is oversized, malformed,
    /// has unknown fields, unsupported format version, or fails rule compilation.
    pub fn from_json_str(json: &str) -> Result<Self> {
        if json.len() > MAX_RULE_PACK_BYTES {
            return Err(PiiWashError::InvalidRulePack {
                reason: format!("rule pack exceeds maximum size of {MAX_RULE_PACK_BYTES} bytes"),
            });
        }

        let pack: Self =
            serde_json::from_str(json).map_err(|err| PiiWashError::InvalidRulePack {
                reason: format!(
                    "malformed rule pack JSON at line {}, column {}",
                    err.line(),
                    err.column()
                ),
            })?;

        pack.validate()?;
        Ok(pack)
    }

    /// Serializes this rule pack into pretty-printed JSON after validating it.
    ///
    /// # Errors
    /// Returns [`PiiWashError::InvalidRulePack`] if validation fails, or
    /// [`PiiWashError::SerializationFailed`] if JSON encoding fails.
    pub fn to_json_pretty(&self) -> Result<String> {
        self.validate()?;
        serde_json::to_string_pretty(self).map_err(|_| PiiWashError::SerializationFailed)
    }

    /// Validates format version, metadata bounds, rule count, and regex compilability.
    ///
    /// # Errors
    /// Returns [`PiiWashError::InvalidRulePack`] or [`PiiWashError::InvalidCustomPattern`]
    /// without exposing sensitive rule bodies or terms.
    pub fn validate(&self) -> Result<()> {
        if self.format != RULE_PACK_FORMAT_V1 {
            return Err(PiiWashError::InvalidRulePack {
                reason: format!("unsupported format; expected '{RULE_PACK_FORMAT_V1}'"),
            });
        }

        let trimmed_name = self.name.trim();
        if trimmed_name.is_empty() || trimmed_name.len() > MAX_NAME_BYTES {
            return Err(PiiWashError::InvalidRulePack {
                reason: format!("pack name must be between 1 and {MAX_NAME_BYTES} bytes"),
            });
        }

        if let Some(desc) = &self.description
            && desc.len() > MAX_DESCRIPTION_BYTES
        {
            return Err(PiiWashError::InvalidRulePack {
                reason: format!("pack description exceeds {MAX_DESCRIPTION_BYTES} bytes"),
            });
        }

        if self.detectors.custom_rules.len() > MAX_CUSTOM_RULES_PER_PACK {
            return Err(PiiWashError::InvalidRulePack {
                reason: format!(
                    "rule pack exceeds maximum of {MAX_CUSTOM_RULES_PER_PACK} custom rules"
                ),
            });
        }

        for rule in &self.detectors.custom_rules {
            validate_custom_rule_bounds(rule)?;
        }

        // Compile custom rules directly to enforce linear-time regex syntax and size limits.
        let _ = CustomRuleDetector::from_rules(&self.detectors.custom_rules)?;
        Ok(())
    }

    /// Applies this rule pack's overrides and custom rules onto `target`.
    ///
    /// Exact duplicate custom rules are skipped while preserving insertion order.
    pub fn apply_to(&self, target: &mut DetectorConfig) {
        if let Some(v) = self.detectors.email {
            target.email = v;
        }
        if let Some(v) = self.detectors.phone {
            target.phone = v;
        }
        if let Some(v) = self.detectors.document_id {
            target.document_id = v;
        }
        if let Some(v) = self.detectors.credit_card {
            target.credit_card = v;
        }
        if let Some(v) = self.detectors.ip_address {
            target.ip_address = v;
        }
        if let Some(locale) = self.detectors.token_locale {
            target.token_locale = locale;
        }

        for rule in &self.detectors.custom_rules {
            if !target.custom_rules.contains(rule) {
                target.custom_rules.push(rule.clone());
            }
        }
    }

    /// Converts this pack into a standalone [`DetectorConfig`] starting from defaults.
    #[must_use]
    pub fn to_detector_config(&self) -> DetectorConfig {
        let mut cfg = DetectorConfig::default();
        self.apply_to(&mut cfg);
        cfg
    }

    /// Merges multiple rule packs in order onto [`DetectorConfig::default()`].
    #[must_use]
    pub fn merge_many(packs: &[Self]) -> DetectorConfig {
        let mut cfg = DetectorConfig::default();
        for pack in packs {
            pack.apply_to(&mut cfg);
        }
        cfg
    }
}

fn validate_custom_rule_bounds(rule: &CustomRule) -> Result<()> {
    match rule {
        CustomRule::Literal { name, term, .. } => {
            if name.trim().is_empty() || name.len() > MAX_NAME_BYTES {
                return Err(PiiWashError::InvalidRulePack {
                    reason: format!(
                        "custom literal rule name must be between 1 and {MAX_NAME_BYTES} bytes"
                    ),
                });
            }
            if term.trim().is_empty() || term.len() > MAX_RULE_BODY_BYTES {
                return Err(PiiWashError::InvalidRulePack {
                    reason: format!(
                        "custom literal rule '{name}' term must be between 1 and {MAX_RULE_BODY_BYTES} bytes"
                    ),
                });
            }
        }
        CustomRule::Regex { name, pattern, .. } => {
            if name.trim().is_empty() || name.len() > MAX_NAME_BYTES {
                return Err(PiiWashError::InvalidRulePack {
                    reason: format!(
                        "custom regex rule name must be between 1 and {MAX_NAME_BYTES} bytes"
                    ),
                });
            }
            if pattern.is_empty() || pattern.len() > MAX_RULE_BODY_BYTES {
                return Err(PiiWashError::InvalidRulePack {
                    reason: format!(
                        "custom regex rule '{name}' pattern must be between 1 and {MAX_RULE_BODY_BYTES} bytes"
                    ),
                });
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::engine::{Engine, TransformMode};
    use crate::types::EntityType;

    #[test]
    fn round_trip_serialization_preserves_config_and_custom_rules() -> Result<()> {
        let config = DetectorConfig {
            email: true,
            phone: false,
            document_id: true,
            credit_card: true,
            ip_address: false,
            token_locale: TokenLocale::En,
            custom_rules: vec![
                CustomRule::Literal {
                    name: "codename".to_owned(),
                    entity_type: EntityType::Organization,
                    term: "Project Orion".to_owned(),
                    case_sensitive: false,
                },
                CustomRule::Regex {
                    name: "ticket_id".to_owned(),
                    entity_type: EntityType::Custom("TICKET".to_owned()),
                    pattern: r"SUP-\d{6}".to_owned(),
                },
            ],
        };

        let pack = RulePack::from_detector_config(
            "Support Team",
            Some("Standard support redaction policy".to_owned()),
            &config,
        )?;

        let json = pack.to_json_pretty()?;
        let parsed = RulePack::from_json_str(&json)?;

        assert_eq!(parsed, pack);
        assert_eq!(parsed.to_detector_config(), config);
        Ok(())
    }

    #[test]
    fn rejects_unknown_format_unknown_fields_invalid_regex_and_empty_literal() {
        let wrong_format = r#"{
            "format": "piiwash-rules-v99",
            "name": "Bad Version",
            "detectors": {}
        }"#;
        assert!(matches!(
            RulePack::from_json_str(wrong_format),
            Err(PiiWashError::InvalidRulePack { .. })
        ));

        let unknown_field = r#"{
            "format": "piiwash-rules-v1",
            "name": "Typo Pack",
            "detectors": { "emial": false }
        }"#;
        assert!(matches!(
            RulePack::from_json_str(unknown_field),
            Err(PiiWashError::InvalidRulePack { .. })
        ));

        let invalid_regex = r#"{
            "format": "piiwash-rules-v1",
            "name": "Broken Regex",
            "detectors": {
                "custom_rules": [
                    {
                        "kind": "regex",
                        "name": "broken",
                        "entity_type": { "custom": "BROKEN" },
                        "pattern": "[unclosed"
                    }
                ]
            }
        }"#;
        assert!(matches!(
            RulePack::from_json_str(invalid_regex),
            Err(PiiWashError::InvalidCustomPattern { .. })
        ));

        let empty_literal = r#"{
            "format": "piiwash-rules-v1",
            "name": "Empty Term",
            "detectors": {
                "custom_rules": [
                    {
                        "kind": "literal",
                        "name": "blank",
                        "entity_type": "person",
                        "term": "   "
                    }
                ]
            }
        }"#;
        assert!(matches!(
            RulePack::from_json_str(empty_literal),
            Err(PiiWashError::InvalidRulePack { .. })
        ));
    }

    #[test]
    fn merge_many_composes_overrides_and_deduplicates_custom_rules() -> Result<()> {
        let base_pack = RulePack::from_json_str(
            r#"{
                "format": "piiwash-rules-v1",
                "name": "Base",
                "detectors": {
                    "phone": false,
                    "token_locale": "en",
                    "custom_rules": [
                        {
                            "kind": "regex",
                            "name": "ticket",
                            "entity_type": { "custom": "TICKET" },
                            "pattern": "CASE-\\d{4}"
                        }
                    ]
                }
            }"#,
        )?;

        let overlay_pack = RulePack::from_json_str(
            r#"{
                "format": "piiwash-rules-v1",
                "name": "Overlay",
                "detectors": {
                    "ip_address": false,
                    "custom_rules": [
                        {
                            "kind": "regex",
                            "name": "ticket",
                            "entity_type": { "custom": "TICKET" },
                            "pattern": "CASE-\\d{4}"
                        },
                        {
                            "kind": "literal",
                            "name": "client",
                            "entity_type": "organization",
                            "term": "Acme North"
                        }
                    ]
                }
            }"#,
        )?;

        let merged = RulePack::merge_many(&[base_pack, overlay_pack]);
        assert!(merged.email);
        assert!(!merged.phone);
        assert!(!merged.ip_address);
        assert_eq!(merged.token_locale, TokenLocale::En);
        assert_eq!(merged.custom_rules.len(), 2);

        let engine = Engine::new(&merged)?;
        let output = engine.anonymize(
            "Acme North opened CASE-1024 for ana@example.com",
            TransformMode::Reversible,
        )?;
        assert_eq!(
            output.text,
            "[ORGANIZATION_1] opened [TICKET_1] for [EMAIL_1]"
        );
        Ok(())
    }

    #[test]
    fn synthetic_fixture_rule_pack_loads_and_matches() -> Result<()> {
        let fixture = include_str!("../../../fixtures/rule-packs/support-team.piiwash-rules.json");
        let pack = RulePack::from_json_str(fixture)?;
        assert_eq!(pack.format, RULE_PACK_FORMAT_V1);

        let engine = Engine::new(&pack.to_detector_config())?;
        let output = engine.anonymize(
            "Project Orion ticket CASE-424211 for ACC-99AB12CD (ana@example.com)",
            TransformMode::Reversible,
        )?;
        assert_eq!(
            output.text,
            "[ORGANIZATION_1] ticket [TICKET_1] for [ACCOUNT_1] ([EMAIL_1])"
        );
        Ok(())
    }

    #[test]
    fn rejects_excessive_rule_count() {
        let mut rules = Vec::with_capacity(MAX_CUSTOM_RULES_PER_PACK + 1);
        for i in 0..=MAX_CUSTOM_RULES_PER_PACK {
            rules.push(CustomRule::Literal {
                name: format!("term_{i}"),
                entity_type: EntityType::Person,
                term: format!("SyntheticName{i}"),
                case_sensitive: false,
            });
        }
        let cfg = DetectorConfig {
            custom_rules: rules,
            ..DetectorConfig::default()
        };
        let err = RulePack::from_detector_config("Too Many", None, &cfg);
        assert!(matches!(err, Err(PiiWashError::InvalidRulePack { .. })));
    }
}

//! User-defined literal and regular-expression detector rules.

use regex::{Regex, RegexBuilder};

use crate::detector::{Detector, followed_by_word_char, preceded_by_word_char};
use crate::error::{PiiWashError, Result};
use crate::types::{Confidence, CustomRule, Detection, EntityType, Span};

/// Maximum number of custom rules allowed when compiling a [`CustomRuleDetector`].
const MAX_CUSTOM_RULES: usize = 256;

/// Maximum UTF-8 byte length for a single literal term or regex pattern.
const MAX_RULE_BODY_BYTES: usize = 4 * 1024;

/// Maximum compiled regex memory budget (1 MiB) to guard against pathological user patterns.
const MAX_CUSTOM_REGEX_SIZE_BYTES: usize = 1 << 20;

struct CompiledCustomRule {
    entity_type: EntityType,
    regex: Regex,
    check_start_word_boundary: bool,
    check_end_word_boundary: bool,
}

/// Detector executing user-provided literal terms and custom regex patterns.
pub struct CustomRuleDetector {
    rules: Vec<CompiledCustomRule>,
}

impl std::fmt::Debug for CustomRuleDetector {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("CustomRuleDetector")
            .field("rule_count", &self.rules.len())
            .finish()
    }
}

impl CustomRuleDetector {
    /// Compiles a slice of [`CustomRule`] definitions into a thread-safe detector.
    ///
    /// # Errors
    /// Returns [`PiiWashError::InvalidConfig`] if a rule name, term, or pattern is empty,
    /// or [`PiiWashError::InvalidCustomPattern`] if a custom regex fails to compile or
    /// exceeds the compiled size limit.
    pub fn from_rules(rules: &[CustomRule]) -> Result<Self> {
        if rules.len() > MAX_CUSTOM_RULES {
            return Err(PiiWashError::InvalidConfig {
                reason: format!("custom rules exceed maximum of {MAX_CUSTOM_RULES}"),
            });
        }

        let mut compiled = Vec::with_capacity(rules.len());

        for rule in rules {
            match rule {
                CustomRule::Literal {
                    name,
                    entity_type,
                    term,
                    case_sensitive,
                } => {
                    if name.trim().is_empty() || term.trim().is_empty() {
                        return Err(PiiWashError::InvalidConfig {
                            reason: "custom literal rule name and term must not be empty"
                                .to_owned(),
                        });
                    }
                    if term.len() > MAX_RULE_BODY_BYTES {
                        return Err(PiiWashError::InvalidConfig {
                            reason: format!(
                                "custom literal rule term exceeds {MAX_RULE_BODY_BYTES} bytes"
                            ),
                        });
                    }
                    let escaped = regex::escape(term);
                    let regex = RegexBuilder::new(&escaped)
                        .case_insensitive(!case_sensitive)
                        .size_limit(MAX_CUSTOM_REGEX_SIZE_BYTES)
                        .dfa_size_limit(MAX_CUSTOM_REGEX_SIZE_BYTES)
                        .build()
                        .map_err(|_| PiiWashError::InvalidCustomPattern {
                            rule_name: name.clone(),
                        })?;

                    let check_start_word_boundary = term
                        .chars()
                        .next()
                        .is_some_and(|ch| ch.is_alphanumeric() || ch == '_');
                    let check_end_word_boundary = term
                        .chars()
                        .next_back()
                        .is_some_and(|ch| ch.is_alphanumeric() || ch == '_');

                    compiled.push(CompiledCustomRule {
                        entity_type: entity_type.clone(),
                        regex,
                        check_start_word_boundary,
                        check_end_word_boundary,
                    });
                }
                CustomRule::Regex {
                    name,
                    entity_type,
                    pattern,
                } => {
                    if name.trim().is_empty() || pattern.is_empty() {
                        return Err(PiiWashError::InvalidConfig {
                            reason: "custom regex rule name and pattern must not be empty"
                                .to_owned(),
                        });
                    }
                    if pattern.len() > MAX_RULE_BODY_BYTES {
                        return Err(PiiWashError::InvalidConfig {
                            reason: format!(
                                "custom regex rule pattern exceeds {MAX_RULE_BODY_BYTES} bytes"
                            ),
                        });
                    }
                    let regex = RegexBuilder::new(pattern)
                        .size_limit(MAX_CUSTOM_REGEX_SIZE_BYTES)
                        .dfa_size_limit(MAX_CUSTOM_REGEX_SIZE_BYTES)
                        .build()
                        .map_err(|_| PiiWashError::InvalidCustomPattern {
                            rule_name: name.clone(),
                        })?;

                    compiled.push(CompiledCustomRule {
                        entity_type: entity_type.clone(),
                        regex,
                        check_start_word_boundary: false,
                        check_end_word_boundary: false,
                    });
                }
            }
        }

        Ok(Self { rules: compiled })
    }
}

impl Detector for CustomRuleDetector {
    fn id(&self) -> &'static str {
        "custom.rule"
    }

    fn detect(&self, text: &str) -> Vec<Detection> {
        let mut detections = Vec::new();

        for rule in &self.rules {
            for m in rule.regex.find_iter(text) {
                if m.start() >= m.end() {
                    continue;
                }
                if rule.check_start_word_boundary && preceded_by_word_char(text, m.start()) {
                    continue;
                }
                if rule.check_end_word_boundary && followed_by_word_char(text, m.end()) {
                    continue;
                }
                detections.push(Detection::new(
                    rule.entity_type.clone(),
                    Span {
                        start: m.start(),
                        end: m.end(),
                    },
                    Confidence::High,
                    self.id(),
                ));
            }
        }

        detections
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn literal_rule_matches_names_respecting_word_boundaries() {
        let rules = vec![
            CustomRule::Literal {
                name: "client_person".to_owned(),
                entity_type: EntityType::Person,
                term: "Juan Pérez".to_owned(),
                case_sensitive: false,
            },
            CustomRule::Literal {
                name: "short_name".to_owned(),
                entity_type: EntityType::Person,
                term: "Ana".to_owned(),
                case_sensitive: false,
            },
        ];

        let Ok(detector) = CustomRuleDetector::from_rules(&rules) else {
            panic!("valid literal rules should compile");
        };

        let text = "El cliente juan pérez compró bananas para Ana.";
        let detections = detector.detect(text);
        let matches: Vec<&str> = detections
            .iter()
            .filter_map(|d| d.span.slice(text))
            .collect();

        // "Ana" inside "bananas" must NOT match.
        assert_eq!(matches, vec!["juan pérez", "Ana"]);
    }

    #[test]
    fn regex_rule_detects_custom_ids_and_rejects_invalid_pattern_safely() {
        let valid_rules = vec![CustomRule::Regex {
            name: "internal_ticket".to_owned(),
            entity_type: EntityType::Custom("TICKET".to_owned()),
            pattern: r"\bCASE-\d{6}\b".to_owned(),
        }];

        let Ok(detector) = CustomRuleDetector::from_rules(&valid_rules) else {
            panic!("valid regex rule should compile");
        };
        let text = "Referencia CASE-004219 cerrada.";
        let detections = detector.detect(text);
        assert_eq!(detections.len(), 1);
        assert_eq!(detections[0].span.slice(text), Some("CASE-004219"));

        let bad_rules = vec![CustomRule::Regex {
            name: "broken_rule".to_owned(),
            entity_type: EntityType::Custom("BAD".to_owned()),
            pattern: "(unclosed-secret-pattern".to_owned(),
        }];
        let err = CustomRuleDetector::from_rules(&bad_rules);
        assert!(matches!(
            err,
            Err(PiiWashError::InvalidCustomPattern { ref rule_name }) if rule_name == "broken_rule"
        ));
        if let Err(e) = err {
            assert!(!format!("{e}").contains("unclosed-secret-pattern"));
        }
    }
}

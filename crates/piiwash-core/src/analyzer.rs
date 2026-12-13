//! Unified PII analyzer coordinating built-in, custom, and external detectors.

use crate::detector::Detector;
use crate::detector::credit_card::CreditCardDetector;
use crate::detector::custom::CustomRuleDetector;
use crate::detector::document_id::DocumentIdDetector;
use crate::detector::email::EmailDetector;
use crate::detector::ip::IpDetector;
use crate::detector::phone::PhoneDetector;
use crate::error::Result;
use crate::resolver::resolve_overlaps;
use crate::types::{Detection, DetectorConfig};

/// Runs enabled PII detectors over text and produces non-overlapping detections.
pub struct Analyzer {
    detectors: Vec<Box<dyn Detector>>,
}

impl std::fmt::Debug for Analyzer {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let ids: Vec<&str> = self.detectors.iter().map(|d| d.id()).collect();
        f.debug_struct("Analyzer").field("detectors", &ids).finish()
    }
}

impl Analyzer {
    /// Builds an [`Analyzer`] from the provided [`DetectorConfig`].
    ///
    /// # Errors
    /// Returns an error if any user-provided custom rule in `config.custom_rules`
    /// is invalid or fails to compile.
    pub fn new(config: &DetectorConfig) -> Result<Self> {
        let mut detectors: Vec<Box<dyn Detector>> = Vec::new();

        if config.email {
            detectors.push(Box::new(EmailDetector::new()));
        }
        if config.credit_card {
            detectors.push(Box::new(CreditCardDetector::new()));
        }
        if config.ip_address {
            detectors.push(Box::new(IpDetector::new()));
        }
        if config.document_id {
            detectors.push(Box::new(DocumentIdDetector::new()));
        }
        if config.phone {
            detectors.push(Box::new(PhoneDetector::new()));
        }
        if !config.custom_rules.is_empty() {
            let custom = CustomRuleDetector::from_rules(&config.custom_rules)?;
            detectors.push(Box::new(custom));
        }

        Ok(Self { detectors })
    }

    /// Creates an [`Analyzer`] with all default built-in detectors enabled.
    ///
    /// # Errors
    /// Propagates any configuration error (infallible for [`DetectorConfig::default`]).
    pub fn with_defaults() -> Result<Self> {
        Self::new(&DetectorConfig::default())
    }

    /// Analyzes `text` and returns strictly non-overlapping, start-sorted detections.
    #[must_use]
    pub fn analyze(&self, text: &str) -> Vec<Detection> {
        if text.is_empty() {
            return Vec::new();
        }

        let mut candidates = Vec::new();
        for detector in &self.detectors {
            candidates.extend(detector.detect(text));
        }

        resolve_overlaps(candidates)
    }

    /// Analyzes `text` and merges externally produced detections (for example,
    /// from a future local ONNX NER model) through the same validation and
    /// overlap-resolution pipeline.
    ///
    /// # Errors
    /// Returns [`crate::PiiWashError::InvalidSpan`] if any external detection
    /// specifies a span out of bounds or not aligned to UTF-8 boundaries of `text`.
    pub fn analyze_with_external(
        &self,
        text: &str,
        external: Vec<Detection>,
    ) -> Result<Vec<Detection>> {
        for det in &external {
            det.span.validate_for(text)?;
        }

        let mut candidates = Vec::new();
        for detector in &self.detectors {
            candidates.extend(detector.detect(text));
        }
        candidates.extend(external);

        Ok(resolve_overlaps(candidates))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::types::{Confidence, CustomRule, EntityType, Span};

    #[test]
    fn analyzes_prompt_example_with_person_rule_cedula_and_email() {
        let config = DetectorConfig {
            custom_rules: vec![CustomRule::Literal {
                name: "cliente_ejemplo".to_owned(),
                entity_type: EntityType::Person,
                term: "Juan Pérez".to_owned(),
                case_sensitive: false,
            }],
            ..DetectorConfig::default()
        };

        let Ok(analyzer) = Analyzer::new(&config) else {
            panic!("analyzer should initialize with valid config");
        };

        let input =
            "El cliente Juan Pérez tiene la cédula 1098765432 y su correo es juan@example.com.";
        let detections = analyzer.analyze(input);

        let summary: Vec<(&EntityType, Option<&str>)> = detections
            .iter()
            .map(|d| (&d.entity_type, d.span.slice(input)))
            .collect();

        assert_eq!(
            summary,
            vec![
                (&EntityType::Person, Some("Juan Pérez")),
                (&EntityType::DocumentId, Some("1098765432")),
                (&EntityType::Email, Some("juan@example.com")),
            ]
        );
    }

    #[test]
    fn analyzes_synthetic_sample_fixture_without_overlaps() {
        let Ok(analyzer) = Analyzer::with_defaults() else {
            panic!("default analyzer should initialize");
        };

        let sample = include_str!("../../../fixtures/sample.txt");
        let detections = analyzer.analyze(sample);

        // Verify strict ordering and zero overlaps.
        for pair in detections.windows(2) {
            assert!(pair[0].span.end <= pair[1].span.start);
        }

        let extracted: Vec<(&EntityType, &str)> = detections
            .iter()
            .filter_map(|d| d.span.slice(sample).map(|s| (&d.entity_type, s)))
            .collect();

        assert!(extracted.contains(&(&EntityType::DocumentId, "1000000123")));
        assert!(extracted.contains(&(&EntityType::CreditCard, "4111-1111-1111-1111")));
        assert!(extracted.contains(&(&EntityType::Email, "ana.torres@example.com")));
        assert!(extracted.contains(&(&EntityType::Phone, "+57 300 000 0199")));
        assert!(extracted.contains(&(&EntityType::IpAddress, "192.0.2.42")));
        assert!(extracted.contains(&(&EntityType::IpAddress, "2001:db8::42")));

        // Repeated email appears twice in sample.txt -> both occurrences detected.
        let email_count = extracted
            .iter()
            .filter(|(t, v)| **t == EntityType::Email && *v == "ana.torres@example.com")
            .count();
        assert_eq!(email_count, 2);
    }

    #[test]
    fn merges_external_ner_detections_and_rejects_invalid_external_spans() {
        let Ok(analyzer) = Analyzer::with_defaults() else {
            panic!("default analyzer should initialize");
        };

        let text = "Contacto: María Gómez <maria@example.com>";
        let Some(start) = text.find("María Gómez") else {
            panic!("name must exist in test string");
        };
        let end = start + "María Gómez".len();

        let external = vec![Detection::new(
            EntityType::Person,
            Span { start, end },
            Confidence::Medium,
            "external.ner",
        )];

        let Ok(merged) = analyzer.analyze_with_external(text, external) else {
            panic!("valid external span should merge");
        };
        assert_eq!(merged.len(), 2);
        assert_eq!(merged[0].entity_type, EntityType::Person);
        assert_eq!(merged[0].span.slice(text), Some("María Gómez"));
        assert_eq!(merged[1].entity_type, EntityType::Email);
        assert_eq!(merged[1].span.slice(text), Some("maria@example.com"));

        // Invalid UTF-8 boundary inside 'í' must return an error.
        let bad_external = vec![Detection::new(
            EntityType::Person,
            Span {
                start,
                end: start + 4,
            },
            Confidence::Medium,
            "external.ner",
        )];
        assert!(analyzer.analyze_with_external(text, bad_external).is_err());
    }

    #[test]
    fn respects_disabled_detectors_in_config() {
        let config = DetectorConfig {
            email: false,
            phone: false,
            document_id: false,
            credit_card: false,
            ip_address: true,
            custom_rules: Vec::new(),
            token_locale: crate::types::TokenLocale::Es,
        };
        let Ok(analyzer) = Analyzer::new(&config) else {
            panic!("config should be valid");
        };

        let text = "Email ana@example.com, tel +57 300 000 0199, IP 192.0.2.42";
        let detections = analyzer.analyze(text);
        assert_eq!(detections.len(), 1);
        assert_eq!(detections[0].entity_type, EntityType::IpAddress);
        assert_eq!(detections[0].span.slice(text), Some("192.0.2.42"));
    }
}

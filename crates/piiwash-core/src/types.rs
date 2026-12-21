//! Core domain types for PII detection and configuration.

use std::borrow::Cow;
use std::fmt;

use serde::{Deserialize, Serialize};

use crate::error::{PiiWashError, Result};

/// Language used for generated structured token prefixes and uniform redaction markers.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TokenLocale {
    /// Spanish token prefixes (`[PERSONA_1]`, `[CORREO_1]`, `[DOCUMENTO_1]`, `[REDACTADO]`).
    #[default]
    Es,
    /// English token prefixes (`[PERSON_1]`, `[EMAIL_1]`, `[DOCUMENT_1]`, `[REDACTED]`).
    En,
}

/// Categories of personally identifiable or confidential information.
#[derive(Debug, Clone, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum EntityType {
    /// Email address (e.g., `ana.torres@example.com`).
    Email,
    /// Phone number (international E.164 or formatted local numbers).
    Phone,
    /// National identity document, tax ID, SSN, passport, etc.
    DocumentId,
    /// Payment card number (validated with Luhn algorithm).
    CreditCard,
    /// IPv4 or IPv6 network address.
    IpAddress,
    /// Person name (populated via explicit user rules or local NER).
    Person,
    /// Organization or company name (populated via local NER or custom rules).
    Organization,
    /// Geographic location or address entity (populated via local NER or custom rules).
    Location,
    /// User-defined category with a custom label.
    Custom(String),
}

impl EntityType {
    /// Returns the structured token prefix using the default Spanish locale (`[CORREO_1]`).
    #[must_use]
    pub fn token_prefix(&self) -> Cow<'static, str> {
        self.token_prefix_for(TokenLocale::Es)
    }

    /// Returns the structured token prefix for the requested [`TokenLocale`].
    #[must_use]
    pub fn token_prefix_for(&self, locale: TokenLocale) -> Cow<'static, str> {
        match (self, locale) {
            (Self::Email, TokenLocale::Es) => Cow::Borrowed("CORREO"),
            (Self::Email, TokenLocale::En) => Cow::Borrowed("EMAIL"),
            (Self::Phone, TokenLocale::Es) => Cow::Borrowed("TELEFONO"),
            (Self::Phone, TokenLocale::En) => Cow::Borrowed("PHONE"),
            (Self::DocumentId, TokenLocale::Es) => Cow::Borrowed("DOCUMENTO"),
            (Self::DocumentId, TokenLocale::En) => Cow::Borrowed("DOCUMENT"),
            (Self::CreditCard, TokenLocale::Es) => Cow::Borrowed("TARJETA"),
            (Self::CreditCard, TokenLocale::En) => Cow::Borrowed("CARD"),
            (Self::IpAddress, _) => Cow::Borrowed("IP"),
            (Self::Person, TokenLocale::Es) => Cow::Borrowed("PERSONA"),
            (Self::Person, TokenLocale::En) => Cow::Borrowed("PERSON"),
            (Self::Organization, TokenLocale::Es) => Cow::Borrowed("ORGANIZACION"),
            (Self::Organization, TokenLocale::En) => Cow::Borrowed("ORGANIZATION"),
            (Self::Location, TokenLocale::Es) => Cow::Borrowed("UBICACION"),
            (Self::Location, TokenLocale::En) => Cow::Borrowed("LOCATION"),
            (Self::Custom(label), _) => {
                let sanitized: String = label
                    .chars()
                    .filter(|c| c.is_ascii_alphanumeric() || *c == '_')
                    .map(|c| c.to_ascii_uppercase())
                    .collect();
                if sanitized.is_empty() {
                    Cow::Borrowed("CUSTOM")
                } else if !sanitized.as_bytes()[0].is_ascii_uppercase() {
                    Cow::Owned(format!("CUSTOM_{sanitized}"))
                } else {
                    Cow::Owned(sanitized)
                }
            }
        }
    }

    /// Returns the deterministic resolution priority used when two detections overlap.
    ///
    /// Higher values take precedence over lower values.
    #[must_use]
    pub fn priority(&self) -> u8 {
        match self {
            Self::Custom(_) => 100,
            Self::Email => 90,
            Self::CreditCard => 85,
            Self::IpAddress => 80,
            Self::Person => 75,
            Self::Organization => 74,
            Self::Location => 73,
            Self::DocumentId => 70,
            Self::Phone => 65,
        }
    }
}

/// Confidence level associated with a detection.
///
/// Pattern matching is heuristic rather than absolute certainty; confidence
/// signals how strongly the match passed structural validation (e.g., Luhn).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Confidence {
    /// Heuristic match that may require closer human review.
    Low = 1,
    /// Context-backed or partially structured match.
    Medium = 2,
    /// Structurally validated match (e.g., Luhn-valid card, valid IP, email).
    High = 3,
}

/// Half-open UTF-8 byte range `[start, end)` within an input text.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
pub struct Span {
    /// Inclusive UTF-8 byte start offset.
    pub start: usize,
    /// Exclusive UTF-8 byte end offset.
    pub end: usize,
}

impl Span {
    /// Creates a validated non-empty byte span.
    ///
    /// # Errors
    /// Returns [`PiiWashError::InvalidSpan`] if `start >= end`.
    pub fn new(start: usize, end: usize) -> Result<Self> {
        if start >= end {
            return Err(PiiWashError::InvalidSpan { start, end });
        }
        Ok(Self { start, end })
    }

    /// Returns the length of this span in UTF-8 bytes.
    #[must_use]
    pub const fn len(&self) -> usize {
        self.end.saturating_sub(self.start)
    }

    /// Returns `true` if the span has zero length.
    #[must_use]
    pub const fn is_empty(&self) -> bool {
        self.start >= self.end
    }

    /// Returns `true` if two half-open spans share at least one byte.
    #[must_use]
    pub const fn overlaps(&self, other: &Self) -> bool {
        self.start < other.end && other.start < self.end
    }

    /// Safely slices `text` using this span, returning `None` if out of bounds
    /// or not aligned to UTF-8 character boundaries.
    #[must_use]
    pub fn slice<'a>(&self, text: &'a str) -> Option<&'a str> {
        text.get(self.start..self.end)
    }

    /// Validates that this span lies within `text` on valid UTF-8 boundaries.
    ///
    /// # Errors
    /// Returns [`PiiWashError::InvalidSpan`] if the span cannot safely slice `text`.
    pub fn validate_for(&self, text: &str) -> Result<()> {
        if self.start < self.end && text.get(self.start..self.end).is_some() {
            Ok(())
        } else {
            Err(PiiWashError::InvalidSpan {
                start: self.start,
                end: self.end,
            })
        }
    }
}

/// A single PII detection within a source text.
///
/// By design, `Detection` stores only offsets and metadata — never a copy of
/// the raw sensitive substring — minimizing memory exposure and preventing
/// accidental PII leaks in logs or debug output.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Detection {
    /// Category of the detected entity.
    pub entity_type: EntityType,
    /// Half-open UTF-8 byte range in the source text.
    pub span: Span,
    /// Confidence assigned by the producing detector.
    pub confidence: Confidence,
    /// Stable identifier of the detector that produced this match.
    pub detector_id: String,
}

impl Detection {
    /// Creates a new detection.
    #[must_use]
    pub fn new(
        entity_type: EntityType,
        span: Span,
        confidence: Confidence,
        detector_id: impl Into<String>,
    ) -> Self {
        Self {
            entity_type,
            span,
            confidence,
            detector_id: detector_id.into(),
        }
    }
}

/// User-defined detection rule (either an exact literal term or a regex pattern).
///
/// Implements a redacted [`fmt::Debug`] so literal terms (such as client names)
/// are never printed in diagnostic logs.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum CustomRule {
    /// Matches an exact term (e.g., `"Juan Pérez"`, `"Proyecto Orion"`) respecting word boundaries.
    Literal {
        /// Human-readable rule identifier.
        name: String,
        /// Target entity category assigned to matches.
        entity_type: EntityType,
        /// Exact string to search for.
        term: String,
        /// Whether matching is case-sensitive.
        #[serde(default)]
        case_sensitive: bool,
    },
    /// Matches a linear-time Rust regular expression.
    Regex {
        /// Human-readable rule identifier.
        name: String,
        /// Target entity category assigned to matches.
        entity_type: EntityType,
        /// Regular expression pattern.
        pattern: String,
    },
}

impl fmt::Debug for CustomRule {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Literal {
                name,
                entity_type,
                case_sensitive,
                ..
            } => f
                .debug_struct("CustomRule::Literal")
                .field("name", name)
                .field("entity_type", entity_type)
                .field("term", &"[REDACTED]")
                .field("case_sensitive", case_sensitive)
                .finish(),
            Self::Regex {
                name, entity_type, ..
            } => f
                .debug_struct("CustomRule::Regex")
                .field("name", name)
                .field("entity_type", entity_type)
                .field("pattern", &"[REDACTED]")
                .finish(),
        }
    }
}

/// Configuration controlling which built-in and custom detectors are active.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[allow(clippy::struct_excessive_bools)]
pub struct DetectorConfig {
    /// Enable email address detection.
    pub email: bool,
    /// Enable phone number detection.
    pub phone: bool,
    /// Enable identity document detection (structured formats + context keywords).
    pub document_id: bool,
    /// Enable payment card detection (with Luhn validation).
    pub credit_card: bool,
    /// Enable IPv4 and IPv6 address detection.
    pub ip_address: bool,
    /// Optional user-defined literal terms and custom regex rules.
    #[serde(default)]
    pub custom_rules: Vec<CustomRule>,
    /// Language used for generated structured tokens (`es` by default, or `en`).
    #[serde(default)]
    pub token_locale: TokenLocale,
}

impl Default for DetectorConfig {
    fn default() -> Self {
        Self {
            email: true,
            phone: true,
            document_id: true,
            credit_card: true,
            ip_address: true,
            custom_rules: Vec::new(),
            token_locale: TokenLocale::Es,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn span_validates_bounds_and_utf8_boundaries() {
        let valid = Span::new(0, 5);
        assert!(valid.is_ok());

        let invalid_empty = Span::new(3, 3);
        assert!(matches!(
            invalid_empty,
            Err(PiiWashError::InvalidSpan { start: 3, end: 3 })
        ));

        let invalid_reversed = Span::new(7, 2);
        assert!(matches!(
            invalid_reversed,
            Err(PiiWashError::InvalidSpan { start: 7, end: 2 })
        ));

        let text = "José Pérez";
        // 'é' occupies bytes 3..5 in "José"
        let mid_char = Span { start: 0, end: 4 };
        assert!(mid_char.slice(text).is_none());
        assert!(mid_char.validate_for(text).is_err());

        let valid_jose = Span { start: 0, end: 5 };
        assert_eq!(valid_jose.slice(text), Some("José"));
        assert!(valid_jose.validate_for(text).is_ok());
    }

    #[test]
    fn span_overlap_logic_handles_adjacent_and_nested() {
        let a = Span { start: 0, end: 5 };
        let adjacent = Span { start: 5, end: 10 };
        let partial = Span { start: 4, end: 8 };
        let nested = Span { start: 1, end: 3 };

        assert!(!a.overlaps(&adjacent));
        assert!(!adjacent.overlaps(&a));
        assert!(a.overlaps(&partial));
        assert!(partial.overlaps(&a));
        assert!(a.overlaps(&nested));
        assert!(nested.overlaps(&a));
    }

    #[test]
    fn entity_type_prefixes_and_priorities_are_well_defined() {
        assert_eq!(EntityType::Email.token_prefix(), "CORREO");
        assert_eq!(EntityType::Phone.token_prefix(), "TELEFONO");
        assert_eq!(EntityType::DocumentId.token_prefix(), "DOCUMENTO");
        assert_eq!(EntityType::CreditCard.token_prefix(), "TARJETA");
        assert_eq!(EntityType::IpAddress.token_prefix(), "IP");
        assert_eq!(EntityType::Person.token_prefix(), "PERSONA");
        assert_eq!(EntityType::Organization.token_prefix(), "ORGANIZACION");
        assert_eq!(EntityType::Location.token_prefix(), "UBICACION");
        assert_eq!(EntityType::Email.token_prefix_for(TokenLocale::En), "EMAIL");
        assert_eq!(EntityType::Phone.token_prefix_for(TokenLocale::En), "PHONE");
        assert_eq!(
            EntityType::DocumentId.token_prefix_for(TokenLocale::En),
            "DOCUMENT"
        );
        assert_eq!(
            EntityType::CreditCard.token_prefix_for(TokenLocale::En),
            "CARD"
        );
        assert_eq!(
            EntityType::Person.token_prefix_for(TokenLocale::En),
            "PERSON"
        );
        assert_eq!(
            EntityType::Organization.token_prefix_for(TokenLocale::En),
            "ORGANIZATION"
        );
        assert_eq!(
            EntityType::Location.token_prefix_for(TokenLocale::En),
            "LOCATION"
        );
        assert_eq!(
            EntityType::Custom("cliente-vip 01".to_owned()).token_prefix(),
            "CLIENTEVIP01"
        );
        assert_eq!(
            EntityType::Custom("!!!".to_owned()).token_prefix(),
            "CUSTOM"
        );

        assert!(EntityType::Custom("x".to_owned()).priority() > EntityType::Email.priority());
        assert!(EntityType::Email.priority() > EntityType::CreditCard.priority());
        assert!(EntityType::CreditCard.priority() > EntityType::DocumentId.priority());
        assert!(EntityType::DocumentId.priority() > EntityType::Phone.priority());
    }

    #[test]
    fn custom_rule_debug_redacts_sensitive_term_and_pattern() {
        let literal = CustomRule::Literal {
            name: "client_name".to_owned(),
            entity_type: EntityType::Person,
            term: "Juan Pérez Secreto".to_owned(),
            case_sensitive: false,
        };
        let debug_str = format!("{literal:?}");
        assert!(debug_str.contains("client_name"));
        assert!(debug_str.contains("[REDACTED]"));
        assert!(!debug_str.contains("Juan Pérez Secreto"));

        let regex_rule = CustomRule::Regex {
            name: "secret_prefix".to_owned(),
            entity_type: EntityType::Custom("TOKEN".to_owned()),
            pattern: "SECRET-[0-9]{8}".to_owned(),
        };
        let regex_debug = format!("{regex_rule:?}");
        assert!(regex_debug.contains("secret_prefix"));
        assert!(!regex_debug.contains("SECRET-"));
    }

    #[test]
    fn detection_debug_contains_no_raw_text() {
        let det = Detection::new(
            EntityType::Email,
            Span { start: 0, end: 22 },
            Confidence::High,
            "builtin.email",
        );
        let debug_str = format!("{det:?}");
        assert!(debug_str.contains("Email"));
        assert!(debug_str.contains("builtin.email"));
    }
}

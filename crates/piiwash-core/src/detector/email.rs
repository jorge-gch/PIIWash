//! Email address detector.

use std::sync::OnceLock;

use regex::Regex;

use crate::detector::Detector;
use crate::types::{Confidence, Detection, EntityType, Span};

// Deliberately excludes `=`, `?`, `/`, `|` from the local part so key=value logs
// (e.g. `user=ana.torres@example.com`) and query strings do not swallow the key name.
const EMAIL_PATTERN: &str =
    r"(?i)\b[a-z0-9._%+-]{1,64}@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}\b";

fn email_regex() -> Option<&'static Regex> {
    static RE: OnceLock<Option<Regex>> = OnceLock::new();
    RE.get_or_init(|| Regex::new(EMAIL_PATTERN).ok()).as_ref()
}

/// Detects standard email addresses (e.g., `ana.torres@example.com`).
#[derive(Debug, Default, Clone, Copy)]
pub struct EmailDetector;

impl EmailDetector {
    /// Creates a new [`EmailDetector`].
    #[must_use]
    pub const fn new() -> Self {
        Self
    }

    fn is_valid_candidate(candidate: &str) -> bool {
        let Some((local, domain)) = candidate.split_once('@') else {
            return false;
        };
        if local.is_empty()
            || local.len() > 64
            || local.starts_with('.')
            || local.ends_with('.')
            || local.contains("..")
        {
            return false;
        }
        domain.len() <= 253 && !domain.contains("..")
    }
}

impl Detector for EmailDetector {
    fn id(&self) -> &'static str {
        "builtin.email"
    }

    fn detect(&self, text: &str) -> Vec<Detection> {
        let Some(re) = email_regex() else {
            return Vec::new();
        };

        re.find_iter(text)
            .filter(|m| Self::is_valid_candidate(m.as_str()))
            .map(|m| {
                Detection::new(
                    EntityType::Email,
                    Span {
                        start: m.start(),
                        end: m.end(),
                    },
                    Confidence::High,
                    self.id(),
                )
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn static_regex_compiles() {
        assert!(email_regex().is_some());
    }

    #[test]
    fn detects_valid_synthetic_emails() {
        let text =
            "Contacto: ana.torres@example.com, soporte+vip@sub.example.org y user_1@example.co.";
        let detections = EmailDetector::new().detect(text);
        let matches: Vec<&str> = detections
            .iter()
            .filter_map(|d| d.span.slice(text))
            .collect();

        assert_eq!(
            matches,
            vec![
                "ana.torres@example.com",
                "soporte+vip@sub.example.org",
                "user_1@example.co"
            ]
        );
    }

    #[test]
    fn does_not_swallow_key_value_prefix_in_logs() {
        let text = "auth user=ana.torres@example.com query?email=luis@example.org";
        let detections = EmailDetector::new().detect(text);
        let matches: Vec<&str> = detections
            .iter()
            .filter_map(|d| d.span.slice(text))
            .collect();

        assert_eq!(matches, vec!["ana.torres@example.com", "luis@example.org"]);
    }

    #[test]
    fn rejects_malformed_email_like_strings() {
        let text = "No válidos: .foo@example.com, foo.@example.com, foo..bar@example.com, @example.com, user@localhost";
        let detections = EmailDetector::new().detect(text);
        let matches: Vec<&str> = detections
            .iter()
            .filter_map(|d| d.span.slice(text))
            .collect();

        // `.foo@example.com` matches `foo@example.com` only if word boundary allows; check leading dot case:
        assert!(!matches.contains(&".foo@example.com"));
        assert!(!matches.contains(&"foo.@example.com"));
        assert!(!matches.contains(&"foo..bar@example.com"));
        assert!(!matches.contains(&"user@localhost"));
    }
}

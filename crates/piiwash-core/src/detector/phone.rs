//! Phone number detector (international E.164 and formatted local numbers).

use std::sync::OnceLock;

use regex::Regex;

use crate::detector::{Detector, followed_by_word_char, preceded_by_word_char};
use crate::types::{Confidence, Detection, EntityType, Span};

// International format starting with `+` and country code (8..=15 digits total).
const INTL_PHONE_PATTERN: &str = r"\+[1-9](?:[ \-.()]*\d){7,14}";

// Local formatted numbers with explicit grouping separators (e.g., `(300) 555-0199`, `300-555-0199`).
const LOCAL_PHONE_PATTERN: &str = r"(?:\(\d{2,4}\)[ \-.]?|\d{3}[ \-.])\d{3,4}[ \-.]\d{3,4}";

fn intl_phone_regex() -> Option<&'static Regex> {
    static RE: OnceLock<Option<Regex>> = OnceLock::new();
    RE.get_or_init(|| Regex::new(INTL_PHONE_PATTERN).ok())
        .as_ref()
}

fn local_phone_regex() -> Option<&'static Regex> {
    static RE: OnceLock<Option<Regex>> = OnceLock::new();
    RE.get_or_init(|| Regex::new(LOCAL_PHONE_PATTERN).ok())
        .as_ref()
}

/// Detects international and formatted local phone numbers while filtering dates and IPs.
#[derive(Debug, Default, Clone, Copy)]
pub struct PhoneDetector;

impl PhoneDetector {
    /// Creates a new [`PhoneDetector`].
    #[must_use]
    pub const fn new() -> Self {
        Self
    }

    fn has_balanced_parens(candidate: &str) -> bool {
        let mut depth: i32 = 0;
        for ch in candidate.chars() {
            match ch {
                '(' => depth += 1,
                ')' => {
                    depth -= 1;
                    if depth < 0 {
                        return false;
                    }
                }
                _ => {}
            }
        }
        depth == 0
    }

    fn is_likely_date(candidate: &str) -> bool {
        let mut parts = candidate.split(['-', '.', '/']);
        let (Some(p0), Some(p1), Some(p2), None) =
            (parts.next(), parts.next(), parts.next(), parts.next())
        else {
            return false;
        };
        let Ok(a) = p0.parse::<u32>() else {
            return false;
        };
        let Ok(b) = p1.parse::<u32>() else {
            return false;
        };
        let Ok(c) = p2.parse::<u32>() else {
            return false;
        };
        let iso_like = (1900..=2100).contains(&a) && (1..=12).contains(&b) && (1..=31).contains(&c);
        let dmy_like = (1..=31).contains(&a) && (1..=12).contains(&b) && (1900..=2100).contains(&c);
        iso_like || dmy_like
    }

    fn preceded_by_digit_or_sep(text: &str, start: usize) -> bool {
        if preceded_by_word_char(text, start) {
            return true;
        }
        text.get(..start)
            .and_then(|s| s.chars().next_back())
            .is_some_and(|ch| ch == '+' || ch == '.')
    }

    fn followed_by_digit_or_dot_digit(text: &str, end: usize) -> bool {
        if followed_by_word_char(text, end) {
            return true;
        }
        text.get(end..).is_some_and(|suffix| {
            let mut chars = suffix.chars();
            matches!(chars.next(), Some('.' | '-'))
                && chars.next().is_some_and(|c| c.is_ascii_digit())
        })
    }

    fn detect_international(&self, text: &str, out: &mut Vec<Detection>) {
        let Some(re) = intl_phone_regex() else {
            return;
        };

        for m in re.find_iter(text) {
            if preceded_by_word_char(text, m.start()) || followed_by_word_char(text, m.end()) {
                continue;
            }
            let raw = m.as_str();
            if !Self::has_balanced_parens(raw) {
                continue;
            }
            let digit_count = raw.bytes().filter(u8::is_ascii_digit).count();
            if !(8..=15).contains(&digit_count) {
                continue;
            }
            out.push(Detection::new(
                EntityType::Phone,
                Span {
                    start: m.start(),
                    end: m.end(),
                },
                Confidence::High,
                self.id(),
            ));
        }
    }

    fn detect_local(&self, text: &str, out: &mut Vec<Detection>) {
        let Some(re) = local_phone_regex() else {
            return;
        };

        for m in re.find_iter(text) {
            if Self::preceded_by_digit_or_sep(text, m.start())
                || Self::followed_by_digit_or_dot_digit(text, m.end())
            {
                continue;
            }
            let raw = m.as_str();
            if !Self::has_balanced_parens(raw) || Self::is_likely_date(raw) {
                continue;
            }
            let digit_count = raw.bytes().filter(u8::is_ascii_digit).count();
            if !(9..=11).contains(&digit_count) {
                continue;
            }
            out.push(Detection::new(
                EntityType::Phone,
                Span {
                    start: m.start(),
                    end: m.end(),
                },
                Confidence::Medium,
                self.id(),
            ));
        }
    }
}

impl Detector for PhoneDetector {
    fn id(&self) -> &'static str {
        "builtin.phone"
    }

    fn detect(&self, text: &str) -> Vec<Detection> {
        let mut detections = Vec::new();
        self.detect_international(text, &mut detections);
        self.detect_local(text, &mut detections);
        detections
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn static_regexes_compile() {
        assert!(intl_phone_regex().is_some());
        assert!(local_phone_regex().is_some());
    }

    #[test]
    fn detects_international_and_local_synthetic_phones() {
        let text = "Teléfonos: +57 300 000 0199, +34 600 000 123, +1-555-010-0199, +573000000199 y (300) 555-0199.";
        let detections = PhoneDetector::new().detect(text);
        let matches: Vec<&str> = detections
            .iter()
            .filter_map(|d| d.span.slice(text))
            .collect();

        assert!(matches.contains(&"+57 300 000 0199"));
        assert!(matches.contains(&"+34 600 000 123"));
        assert!(matches.contains(&"+1-555-010-0199"));
        assert!(matches.contains(&"+573000000199"));
        assert!(matches.contains(&"(300) 555-0199"));
    }

    #[test]
    fn ignores_dates_ips_and_short_numbers() {
        let text = "Fecha 2026-01-15, IP 192.0.2.42, orden #123456, monto 100.50.";
        let detections = PhoneDetector::new().detect(text);
        assert!(detections.is_empty());
    }
}

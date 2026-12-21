//! Identity document detector (structured national IDs + context-triggered IDs).

use std::sync::OnceLock;

use regex::Regex;

use crate::detector::Detector;
use crate::types::{Confidence, Detection, EntityType, Span};

const SSN_PATTERN: &str = r"\b(\d{3})-(\d{2})-(\d{4})\b";
const SPANISH_DNI_NIE_PATTERN: &str = r"\b(?:(\d{8})([A-Z])|([XYZ])(\d{7})([A-Z]))\b";
const CHILEAN_RUT_PATTERN: &str = r"\b\d{1,2}\.\d{3}\.\d{3}-[\dkK]\b";
const MEXICAN_CURP_PATTERN: &str = r"\b[A-Z]{4}\d{6}[HM][A-Z]{5}[A-Z0-9]\d\b";

// Captures ONLY the document identifier (`id` group) when preceded by an explicit document keyword.
// Example: "la cédula 1098765432" -> span covers "1098765432".
const CONTEXT_DOC_PATTERN: &str = r"(?i)\b(?:c[eé]dula(?:\s+de\s+(?:ciudadan[ií]a|identidad|extranjer[ií]a))?|c\.?c\.?|c\.?i\.?|d\.?n\.?i\.?|n\.?i\.?e\.?|n\.?i\.?f\.?|n\.?i\.?t\.?|r\.?u\.?t\.?|curp|rfc|ssn|pasaporte|passport|documento(?:\s+de\s+identidad)?|identificaci[oó]n|doc)\b(?:\s*(?:n[°ºo.]?|n[uú]m(?:ero)?\.?|#))?[\s:=#\-]{1,4}(?P<id>(?:[A-Z]{1,3}[\-]?)?\d[\d.\-]{4,14}[A-Z0-9]?)\b";

const DNI_LETTERS: &[u8; 23] = b"TRWAGMYFPDXBNJZSQVHLCKE";

fn ssn_regex() -> Option<&'static Regex> {
    static RE: OnceLock<Option<Regex>> = OnceLock::new();
    RE.get_or_init(|| Regex::new(SSN_PATTERN).ok()).as_ref()
}

fn dni_regex() -> Option<&'static Regex> {
    static RE: OnceLock<Option<Regex>> = OnceLock::new();
    RE.get_or_init(|| Regex::new(SPANISH_DNI_NIE_PATTERN).ok())
        .as_ref()
}

fn rut_regex() -> Option<&'static Regex> {
    static RE: OnceLock<Option<Regex>> = OnceLock::new();
    RE.get_or_init(|| Regex::new(CHILEAN_RUT_PATTERN).ok())
        .as_ref()
}

fn curp_regex() -> Option<&'static Regex> {
    static RE: OnceLock<Option<Regex>> = OnceLock::new();
    RE.get_or_init(|| Regex::new(MEXICAN_CURP_PATTERN).ok())
        .as_ref()
}

fn context_doc_regex() -> Option<&'static Regex> {
    static RE: OnceLock<Option<Regex>> = OnceLock::new();
    RE.get_or_init(|| Regex::new(CONTEXT_DOC_PATTERN).ok())
        .as_ref()
}

/// Validates the official modulo-23 control letter of a Spanish DNI or NIE.
#[must_use]
pub fn is_valid_spanish_dni_nie(number_part: &str, nie_prefix: Option<char>, letter: char) -> bool {
    let prefix_val: usize = match nie_prefix {
        None | Some('X') => 0,
        Some('Y') => 1,
        Some('Z') => 2,
        Some(_) => return false,
    };
    if number_part.is_empty() || !number_part.bytes().all(|b| b.is_ascii_digit()) {
        return false;
    }
    let Ok(base_num) = number_part.parse::<usize>() else {
        return false;
    };
    let num = if nie_prefix.is_some() {
        let Some(offset) = prefix_val.checked_mul(10_000_000) else {
            return false;
        };
        let Some(total) = offset.checked_add(base_num) else {
            return false;
        };
        total
    } else {
        base_num
    };
    let expected = DNI_LETTERS[num % 23] as char;
    expected == letter
}

/// Detects national identity documents via structured formats and context keywords.
#[derive(Debug, Default, Clone, Copy)]
pub struct DocumentIdDetector;

impl DocumentIdDetector {
    /// Creates a new [`DocumentIdDetector`].
    #[must_use]
    pub const fn new() -> Self {
        Self
    }

    fn detect_ssn(&self, text: &str, out: &mut Vec<Detection>) {
        let Some(re) = ssn_regex() else {
            return;
        };

        for caps in re.captures_iter(text) {
            let (Some(full), Some(area), Some(group), Some(serial)) =
                (caps.get(0), caps.get(1), caps.get(2), caps.get(3))
            else {
                continue;
            };
            let Ok(area_num) = area.as_str().parse::<u16>() else {
                continue;
            };
            if area_num == 0 || area_num == 666 || area_num >= 900 {
                continue;
            }
            if group.as_str() == "00" || serial.as_str() == "0000" {
                continue;
            }
            out.push(Detection::new(
                EntityType::DocumentId,
                Span {
                    start: full.start(),
                    end: full.end(),
                },
                Confidence::High,
                self.id(),
            ));
        }
    }

    fn detect_spanish_dni(&self, text: &str, out: &mut Vec<Detection>) {
        let Some(re) = dni_regex() else {
            return;
        };

        for caps in re.captures_iter(text) {
            let Some(full) = caps.get(0) else {
                continue;
            };
            let is_valid = if let (Some(digits), Some(letter)) = (caps.get(1), caps.get(2)) {
                letter
                    .as_str()
                    .chars()
                    .next()
                    .is_some_and(|ch| is_valid_spanish_dni_nie(digits.as_str(), None, ch))
            } else if let (Some(prefix), Some(digits), Some(letter)) =
                (caps.get(3), caps.get(4), caps.get(5))
            {
                match (
                    prefix.as_str().chars().next(),
                    letter.as_str().chars().next(),
                ) {
                    (Some(p), Some(l)) => is_valid_spanish_dni_nie(digits.as_str(), Some(p), l),
                    _ => false,
                }
            } else {
                false
            };

            if is_valid {
                out.push(Detection::new(
                    EntityType::DocumentId,
                    Span {
                        start: full.start(),
                        end: full.end(),
                    },
                    Confidence::High,
                    self.id(),
                ));
            }
        }
    }

    fn detect_structured_latam(&self, text: &str, out: &mut Vec<Detection>) {
        if let Some(re) = rut_regex() {
            for m in re.find_iter(text) {
                out.push(Detection::new(
                    EntityType::DocumentId,
                    Span {
                        start: m.start(),
                        end: m.end(),
                    },
                    Confidence::Medium,
                    self.id(),
                ));
            }
        }
        if let Some(re) = curp_regex() {
            for m in re.find_iter(text) {
                out.push(Detection::new(
                    EntityType::DocumentId,
                    Span {
                        start: m.start(),
                        end: m.end(),
                    },
                    Confidence::High,
                    self.id(),
                ));
            }
        }
    }

    fn detect_contextual(&self, text: &str, out: &mut Vec<Detection>) {
        let Some(re) = context_doc_regex() else {
            return;
        };

        for caps in re.captures_iter(text) {
            let Some(id_match) = caps.name("id") else {
                continue;
            };
            let value = id_match.as_str();
            let digit_count = value.bytes().filter(u8::is_ascii_digit).count();
            if digit_count < 5 || value.contains("..") || value.contains("--") {
                continue;
            }
            out.push(Detection::new(
                EntityType::DocumentId,
                Span {
                    start: id_match.start(),
                    end: id_match.end(),
                },
                Confidence::Medium,
                self.id(),
            ));
        }
    }
}

impl Detector for DocumentIdDetector {
    fn id(&self) -> &'static str {
        "builtin.document_id"
    }

    fn detect(&self, text: &str) -> Vec<Detection> {
        let mut detections = Vec::new();
        self.detect_ssn(text, &mut detections);
        self.detect_spanish_dni(text, &mut detections);
        self.detect_structured_latam(text, &mut detections);
        self.detect_contextual(text, &mut detections);
        detections
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn static_regexes_compile() {
        assert!(ssn_regex().is_some());
        assert!(dni_regex().is_some());
        assert!(rut_regex().is_some());
        assert!(curp_regex().is_some());
        assert!(context_doc_regex().is_some());
    }

    #[test]
    fn detects_contextual_cedula_without_capturing_keyword() {
        let text = "El cliente tiene la cédula 1098765432 y CC 1000000123.";
        let detections = DocumentIdDetector::new().detect(text);
        let matches: Vec<&str> = detections
            .iter()
            .filter_map(|d| d.span.slice(text))
            .collect();

        assert_eq!(matches, vec!["1098765432", "1000000123"]);
    }

    #[test]
    fn detects_structured_ssn_dni_rut_and_curp() {
        // 12345678 % 23 == 14 -> 'Z'
        let text = "SSN 123-45-6789, DNI 12345678Z, RUT 12.345.678-K, CURP ABCD900101HDFXYZ01";
        let detections = DocumentIdDetector::new().detect(text);
        let matches: Vec<&str> = detections
            .iter()
            .filter_map(|d| d.span.slice(text))
            .collect();

        assert!(matches.contains(&"123-45-6789"));
        assert!(matches.contains(&"12345678Z"));
        assert!(matches.contains(&"12.345.678-K"));
        assert!(matches.contains(&"ABCD900101HDFXYZ01"));
    }

    #[test]
    fn ignores_invalid_ssn_and_plain_numbers_without_context() {
        let text = "Pedido 1098765432, SSN inválido 666-00-0000, documento importante sin número.";
        let detections = DocumentIdDetector::new().detect(text);
        assert!(detections.is_empty());
    }
}

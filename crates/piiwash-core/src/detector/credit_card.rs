//! Payment card detector validated with the Luhn checksum algorithm.

use std::sync::OnceLock;

use regex::Regex;
use zeroize::Zeroizing;

use crate::detector::{Detector, followed_by_word_char, preceded_by_word_char};
use crate::types::{Confidence, Detection, EntityType, Span};

// Matches sequences of 13..=19 digits optionally separated by single spaces or hyphens.
const CARD_CANDIDATE_PATTERN: &str = r"\d(?:[ -]?\d){12,18}";

fn card_regex() -> Option<&'static Regex> {
    static RE: OnceLock<Option<Regex>> = OnceLock::new();
    RE.get_or_init(|| Regex::new(CARD_CANDIDATE_PATTERN).ok())
        .as_ref()
}

/// Validates a string of ASCII digits using the Luhn (mod-10) algorithm.
///
/// Returns `false` if the slice is empty or contains non-ASCII-digit bytes.
#[must_use]
pub fn is_valid_luhn(digits: &str) -> bool {
    if digits.is_empty() || !digits.bytes().all(|b| b.is_ascii_digit()) {
        return false;
    }

    let mut sum: u32 = 0;
    let mut double_next = false;

    for byte in digits.bytes().rev() {
        let mut digit = u32::from(byte - b'0');
        if double_next {
            digit *= 2;
            if digit > 9 {
                digit -= 9;
            }
        }
        sum += digit;
        double_next = !double_next;
    }

    sum.is_multiple_of(10)
}

/// Returns `true` if `digits` matches a well-known payment card IIN/BIN prefix and length.
fn matches_known_card_network(digits: &str) -> bool {
    let len = digits.len();
    // Visa: starts with 4, length 13, 16, or 19.
    if digits.starts_with('4') && matches!(len, 13 | 16 | 19) {
        return true;
    }
    // Amex: starts with 34 or 37, length 15.
    if (digits.starts_with("34") || digits.starts_with("37")) && len == 15 {
        return true;
    }
    // Mastercard: 51-55 or 2221-2720, length 16.
    if len == 16 {
        if let Some(p2) = digits.get(..2).and_then(|s| s.parse::<u16>().ok())
            && (51..=55).contains(&p2)
        {
            return true;
        }
        if let Some(p4) = digits.get(..4).and_then(|s| s.parse::<u16>().ok())
            && (2221..=2720).contains(&p4)
        {
            return true;
        }
    }
    // Discover: 6011, 65, 644-649, length 16 or 19.
    if matches!(len, 16 | 19) {
        if digits.starts_with("6011") || digits.starts_with("65") {
            return true;
        }
        if let Some(p3) = digits.get(..3).and_then(|s| s.parse::<u16>().ok())
            && (644..=649).contains(&p3)
        {
            return true;
        }
    }
    // Diners Club: 300-305, 36, 38, length 14 or 16.
    if matches!(len, 14 | 16) {
        if digits.starts_with("36") || digits.starts_with("38") {
            return true;
        }
        if let Some(p3) = digits.get(..3).and_then(|s| s.parse::<u16>().ok())
            && (300..=305).contains(&p3)
        {
            return true;
        }
    }
    // JCB: 3528-3589, length 16-19.
    if (16..=19).contains(&len)
        && let Some(p4) = digits.get(..4).and_then(|s| s.parse::<u16>().ok())
        && (3528..=3589).contains(&p4)
    {
        return true;
    }
    false
}

/// Detects payment card numbers validated via the Luhn checksum algorithm.
#[derive(Debug, Default, Clone, Copy)]
pub struct CreditCardDetector;

impl CreditCardDetector {
    /// Creates a new [`CreditCardDetector`].
    #[must_use]
    pub const fn new() -> Self {
        Self
    }

    fn all_same_digit(digits: &str) -> bool {
        let mut bytes = digits.bytes();
        let Some(first) = bytes.next() else {
            return true;
        };
        bytes.all(|b| b == first)
    }
}

impl Detector for CreditCardDetector {
    fn id(&self) -> &'static str {
        "builtin.credit_card"
    }

    fn detect(&self, text: &str) -> Vec<Detection> {
        let Some(re) = card_regex() else {
            return Vec::new();
        };

        let mut detections = Vec::new();

        for m in re.find_iter(text) {
            // Avoid matching inside a longer alphanumeric token or 20+ digit ID.
            if preceded_by_word_char(text, m.start()) || followed_by_word_char(text, m.end()) {
                continue;
            }

            let raw = m.as_str();
            let mut digits_buf = Zeroizing::new([0u8; 19]);
            let mut digit_len = 0usize;
            let mut too_long = false;
            for b in raw.bytes() {
                if b.is_ascii_digit() {
                    if digit_len >= digits_buf.len() {
                        too_long = true;
                        break;
                    }
                    digits_buf[digit_len] = b;
                    digit_len += 1;
                }
            }
            if too_long || !(13..=19).contains(&digit_len) {
                continue;
            }
            let Ok(digits) = std::str::from_utf8(&digits_buf[..digit_len]) else {
                continue;
            };
            if Self::all_same_digit(digits) {
                continue;
            }
            if !is_valid_luhn(digits) {
                continue;
            }

            let known_network = matches_known_card_network(digits);
            let has_card_separators = raw.contains(' ') || raw.contains('-');

            // Require either a known card network or standard card grouping separators to limit
            // false positives on arbitrary Luhn-valid numeric identifiers.
            if !known_network && !has_card_separators {
                continue;
            }

            let confidence = if known_network {
                Confidence::High
            } else {
                Confidence::Medium
            };

            detections.push(Detection::new(
                EntityType::CreditCard,
                Span {
                    start: m.start(),
                    end: m.end(),
                },
                confidence,
                self.id(),
            ));
        }

        detections
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn static_regex_compiles() {
        assert!(card_regex().is_some());
    }

    #[test]
    fn luhn_accepts_valid_test_cards_and_rejects_typos() {
        // Standard synthetic test cards (Visa, Mastercard, Amex).
        assert!(is_valid_luhn("4111111111111111"));
        assert!(is_valid_luhn("5500000000000004"));
        assert!(is_valid_luhn("378282246310005"));

        // Single-digit typo fails Luhn.
        assert!(!is_valid_luhn("4111111111111112"));
        assert!(!is_valid_luhn("5500000000000005"));
        assert!(!is_valid_luhn(""));
        assert!(!is_valid_luhn("4111-1111"));
    }

    #[test]
    fn detects_formatted_and_compact_synthetic_cards() {
        let text = "Visa 4111-1111-1111-1111, MC 5500 0000 0000 0004 y Amex 378282246310005.";
        let detections = CreditCardDetector::new().detect(text);
        let matches: Vec<&str> = detections
            .iter()
            .filter_map(|d| d.span.slice(text))
            .collect();

        assert_eq!(
            matches,
            vec![
                "4111-1111-1111-1111",
                "5500 0000 0000 0004",
                "378282246310005"
            ]
        );
        assert!(detections.iter().all(|d| d.confidence == Confidence::High));
    }

    #[test]
    fn ignores_invalid_luhn_and_all_zeros() {
        let text = "Invalid 4111-1111-1111-1112 and zeros 0000 0000 0000 0000 and long 41111111111111119999.";
        let detections = CreditCardDetector::new().detect(text);
        assert!(detections.is_empty());
    }
}

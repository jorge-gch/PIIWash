//! IPv4 and IPv6 address detector validated against `std::net`.

use std::net::{Ipv4Addr, Ipv6Addr};
use std::str::FromStr;
use std::sync::OnceLock;

use regex::Regex;

use crate::detector::{Detector, followed_by_word_char, preceded_by_word_char};
use crate::types::{Confidence, Detection, EntityType, Span};

const IPV4_PATTERN: &str = r"\b(?:\d{1,3}\.){3}\d{1,3}\b";
// Broad candidate for colon-separated IPv6 addresses; strictly validated with `Ipv6Addr::from_str`.
const IPV6_PATTERN: &str = r"(?i)(?:[0-9a-f]{0,4}:){2,7}[0-9a-f]{0,4}(?:\.\d{1,3}){0,3}";

fn ipv4_regex() -> Option<&'static Regex> {
    static RE: OnceLock<Option<Regex>> = OnceLock::new();
    RE.get_or_init(|| Regex::new(IPV4_PATTERN).ok()).as_ref()
}

fn ipv6_regex() -> Option<&'static Regex> {
    static RE: OnceLock<Option<Regex>> = OnceLock::new();
    RE.get_or_init(|| Regex::new(IPV6_PATTERN).ok()).as_ref()
}

/// Detects valid IPv4 and IPv6 addresses while reducing version-number false positives.
#[derive(Debug, Default, Clone, Copy)]
pub struct IpDetector;

impl IpDetector {
    /// Creates a new [`IpDetector`].
    #[must_use]
    pub const fn new() -> Self {
        Self
    }

    fn is_likely_version_or_oid(text: &str, start: usize, end: usize) -> bool {
        // Reject software versions such as `v1.2.3.4` or OIDs like `1.2.3.4.5`.
        let preceded_by_version_or_dot = text
            .get(..start)
            .and_then(|s| s.chars().next_back())
            .is_some_and(|ch| ch == 'v' || ch == 'V' || ch == '.');

        let followed_by_dot_digit = text.get(end..).is_some_and(|suffix| {
            let mut chars = suffix.chars();
            chars.next() == Some('.') && chars.next().is_some_and(|c| c.is_ascii_digit())
        });

        preceded_by_version_or_dot || followed_by_dot_digit
    }

    fn detect_ipv4(&self, text: &str, out: &mut Vec<Detection>) {
        let Some(re) = ipv4_regex() else {
            return;
        };

        for m in re.find_iter(text) {
            if Self::is_likely_version_or_oid(text, m.start(), m.end()) {
                continue;
            }
            if Ipv4Addr::from_str(m.as_str()).is_ok() {
                out.push(Detection::new(
                    EntityType::IpAddress,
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

    fn detect_ipv6(&self, text: &str, out: &mut Vec<Detection>) {
        let Some(re) = ipv6_regex() else {
            return;
        };

        for m in re.find_iter(text) {
            let candidate = m.as_str();
            // Skip bare `::` or strings lacking hex digits, and ensure clean word boundaries.
            if !candidate.chars().any(|c| c.is_ascii_hexdigit()) {
                continue;
            }
            if preceded_by_word_char(text, m.start()) || followed_by_word_char(text, m.end()) {
                continue;
            }
            if Ipv6Addr::from_str(candidate).is_ok() {
                out.push(Detection::new(
                    EntityType::IpAddress,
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
}

impl Detector for IpDetector {
    fn id(&self) -> &'static str {
        "builtin.ip"
    }

    fn detect(&self, text: &str) -> Vec<Detection> {
        let mut detections = Vec::new();
        self.detect_ipv4(text, &mut detections);
        self.detect_ipv6(text, &mut detections);
        detections
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn static_regexes_compile() {
        assert!(ipv4_regex().is_some());
        assert!(ipv6_regex().is_some());
    }

    #[test]
    fn detects_valid_ipv4_and_ipv6_addresses() {
        let text =
            "Acceso desde 192.0.2.42 y respaldo 2001:db8::42 o fe80::1ff:fe23:4567:890a y ::1.";
        let detections = IpDetector::new().detect(text);
        let matches: Vec<&str> = detections
            .iter()
            .filter_map(|d| d.span.slice(text))
            .collect();

        assert_eq!(
            matches,
            vec![
                "192.0.2.42",
                "2001:db8::42",
                "fe80::1ff:fe23:4567:890a",
                "::1"
            ]
        );
    }

    #[test]
    fn ignores_invalid_octets_versions_oids_and_timestamps() {
        let text = "Invalid 999.1.2.3, version v1.2.3.4, OID 1.3.6.1.4.1, time 10:15:01, rust foo::bar::baz, bare ::.";
        let detections = IpDetector::new().detect(text);
        assert!(detections.is_empty());
    }
}

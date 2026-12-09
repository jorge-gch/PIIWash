//! UTF-8 byte offset <-> UTF-16 code unit offset conversion helpers.
//!
//! Rust strings are indexed by UTF-8 bytes, whereas JavaScript strings and DOM
//! text selection/highlighting APIs use UTF-16 code units. Converting cleanly
//! prevents off-by-one highlights on accented Spanish letters (`á`, `ñ`) and
//! 4-byte emojis (`🌳`, `🔒`).

/// Incremental converter that maps sorted UTF-8 byte offsets to UTF-16 code unit offsets in O(n).
pub(crate) struct Utf16Mapper<'a> {
    text: &'a str,
    last_utf8: usize,
    last_utf16: usize,
}

impl<'a> Utf16Mapper<'a> {
    pub(crate) const fn new(text: &'a str) -> Self {
        Self {
            text,
            last_utf8: 0,
            last_utf16: 0,
        }
    }

    /// Maps a monotonically non-decreasing UTF-8 byte offset to its UTF-16 offset.
    pub(crate) fn utf8_to_utf16(&mut self, byte_offset: usize) -> usize {
        if byte_offset < self.last_utf8 {
            return self
                .text
                .get(..byte_offset)
                .map_or(0, |s| s.encode_utf16().count());
        }

        if let Some(delta) = self.text.get(self.last_utf8..byte_offset) {
            self.last_utf16 += delta.encode_utf16().count();
            self.last_utf8 = byte_offset;
        }
        self.last_utf16
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_ascii_accents_and_surrogate_pair_emojis_accurately() {
        // 'é' = 2 UTF-8 bytes, 1 UTF-16 unit.
        // '🌳' = 4 UTF-8 bytes, 2 UTF-16 units.
        let text = "José 🌳 ana@example.com";
        let Some(email_start) = text.find("ana@example.com") else {
            panic!("email must exist in test string");
        };
        let email_end = email_start + "ana@example.com".len();

        let mut mapper = Utf16Mapper::new(text);
        let u16_start = mapper.utf8_to_utf16(email_start);
        let u16_end = mapper.utf8_to_utf16(email_end);

        // "José " = 5 UTF-16 units, "🌳" = 2 UTF-16 units, " " = 1 UTF-16 unit -> total 8.
        assert_eq!(u16_start, 8);
        assert_eq!(u16_end, 8 + "ana@example.com".len());

        // Verify slicing the UTF-16 representation recovers the exact email.
        let utf16_units: Vec<u16> = text.encode_utf16().collect();
        let recovered = String::from_utf16(&utf16_units[u16_start..u16_end]);
        assert_eq!(recovered.ok().as_deref(), Some("ana@example.com"));
    }
}

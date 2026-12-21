//! UTF-8 byte offset <-> UTF-16 code unit offset conversion helpers.
//!
//! Rust strings are indexed by UTF-8 bytes, whereas JavaScript strings and DOM
//! text selection/highlighting APIs use UTF-16 code units. Converting cleanly
//! prevents off-by-one highlights on accented Spanish letters (`á`, `ñ`) and
//! 4-byte emojis (`🌳`, `🔒`).

use std::collections::BTreeMap;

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

/// Converts a JavaScript UTF-16 code unit offset into a valid Rust UTF-8 byte offset.
///
/// Returns `None` if `utf16_offset` exceeds the UTF-16 length of `text` or lands
/// inside a UTF-16 surrogate pair (e.g., halfway through a 4-byte emoji).
#[cfg(test)]
pub(crate) fn utf16_to_utf8_offset(text: &str, utf16_offset: usize) -> Option<usize> {
    let mut current_utf16 = 0usize;

    for (byte_idx, ch) in text.char_indices() {
        if current_utf16 == utf16_offset {
            return Some(byte_idx);
        }
        current_utf16 += ch.len_utf16();
        if current_utf16 > utf16_offset {
            // Target landed in the middle of a surrogate pair.
            return None;
        }
    }

    if current_utf16 == utf16_offset {
        Some(text.len())
    } else {
        None
    }
}

/// Resolves a batch of UTF-16 code unit offsets into UTF-8 byte offsets in a single
/// `O(n + m log m)` pass over `text`.
///
/// Returns `None` if any requested offset exceeds the UTF-16 length of `text` or lands
/// inside a UTF-16 surrogate pair (e.g., halfway through a 4-byte emoji).
pub(crate) fn map_utf16_offsets_to_utf8(
    text: &str,
    offsets: &[usize],
) -> Option<BTreeMap<usize, usize>> {
    let mut resolved = BTreeMap::new();
    if offsets.is_empty() {
        return Some(resolved);
    }

    let mut sorted = offsets.to_vec();
    sorted.sort_unstable();
    sorted.dedup();

    let mut target_idx = 0usize;
    let mut current_utf16 = 0usize;

    for (byte_idx, ch) in text.char_indices() {
        if target_idx < sorted.len() && sorted[target_idx] < current_utf16 {
            // Earlier offset landed inside a surrogate pair.
            return None;
        }
        if target_idx < sorted.len() && sorted[target_idx] == current_utf16 {
            resolved.insert(sorted[target_idx], byte_idx);
            target_idx += 1;
        }
        if target_idx >= sorted.len() {
            return Some(resolved);
        }
        current_utf16 += ch.len_utf16();
    }

    while target_idx < sorted.len() {
        if sorted[target_idx] == current_utf16 {
            resolved.insert(sorted[target_idx], text.len());
            target_idx += 1;
        } else {
            return None;
        }
    }

    Some(resolved)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn property_utf8_utf16_roundtrip_and_batch_equivalence() {
        let alphabet: &[char] = &['a', 'Z', ' ', 'á', 'ñ', '€', '中', '🌳', '🔒', '\n'];
        let mut seed: u64 = 0x9E37_79B9_7F4A_7C15;
        let mut next_u64 = || {
            seed ^= seed << 13;
            seed ^= seed >> 7;
            seed ^= seed << 17;
            seed
        };

        for _ in 0..120 {
            let len = (next_u64() % 48) as usize;
            let mut s = String::new();
            let mut boundaries = vec![0usize];
            for _ in 0..len {
                let ch = alphabet[(next_u64() as usize) % alphabet.len()];
                s.push(ch);
                boundaries.push(s.len());
            }

            let mut mapper = Utf16Mapper::new(&s);
            let utf16_units: Vec<u16> = s.encode_utf16().collect();
            let mut u16_offsets = Vec::with_capacity(boundaries.len());

            for &b in &boundaries {
                let u16_off = mapper.utf8_to_utf16(b);
                u16_offsets.push(u16_off);
                assert_eq!(utf16_to_utf8_offset(&s, u16_off), Some(b));
            }

            let Some(batch) = map_utf16_offsets_to_utf8(&s, &u16_offsets) else {
                panic!("batch UTF-16 mapping should succeed for valid boundaries");
            };
            for (&b, &u16_off) in boundaries.iter().zip(u16_offsets.iter()) {
                assert_eq!(batch.get(&u16_off).copied(), Some(b));
            }

            // Slice equivalence check on pseudo-random spans.
            if boundaries.len() >= 2 {
                let i = (next_u64() as usize) % boundaries.len();
                let j = (next_u64() as usize) % boundaries.len();
                let (lo, hi) = if i <= j { (i, j) } else { (j, i) };
                let utf8_slice = &s[boundaries[lo]..boundaries[hi]];
                let u16_slice = &utf16_units[u16_offsets[lo]..u16_offsets[hi]];
                assert_eq!(
                    String::from_utf16(u16_slice).ok().as_deref(),
                    Some(utf8_slice)
                );
            }

            // Verify mid-surrogate rejection on every 4-byte emoji.
            let mut cur_u16 = 0usize;
            for ch in s.chars() {
                if ch.len_utf16() == 2 {
                    assert_eq!(utf16_to_utf8_offset(&s, cur_u16 + 1), None);
                    assert_eq!(map_utf16_offsets_to_utf8(&s, &[cur_u16 + 1]), None);
                }
                cur_u16 += ch.len_utf16();
            }
        }
    }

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

        // Verify exact reverse conversion UTF-16 -> UTF-8.
        assert_eq!(utf16_to_utf8_offset(text, 0), Some(0));
        assert_eq!(utf16_to_utf8_offset(text, u16_start), Some(email_start));
        assert_eq!(utf16_to_utf8_offset(text, u16_end), Some(email_end));
        assert_eq!(
            utf16_to_utf8_offset(text, text.encode_utf16().count()),
            Some(text.len())
        );

        // Mid-surrogate offset inside '🌳' (UTF-16 index 6) and out-of-bounds must return None.
        assert_eq!(utf16_to_utf8_offset(text, 6), None);
        assert_eq!(utf16_to_utf8_offset(text, 999), None);
    }
}

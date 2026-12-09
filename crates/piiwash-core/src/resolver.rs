//! Deterministic resolution of overlapping PII detections.

use std::cmp::Ordering;
use std::collections::BTreeMap;

use crate::types::Detection;

/// Resolves overlapping detections into a strictly non-overlapping, start-sorted list
/// in `O(k log k)` time.
///
/// Precedence rules (applied deterministically):
/// 1. Higher [`crate::EntityType::priority`] wins.
/// 2. Higher [`crate::Confidence`] wins.
/// 3. Longer [`crate::Span`] wins (preferring full match over partial sub-match).
/// 4. Earlier `span.start` wins.
/// 5. Lexicographically smaller `detector_id` wins.
#[must_use]
pub fn resolve_overlaps(mut detections: Vec<Detection>) -> Vec<Detection> {
    detections.retain(|d| !d.span.is_empty());

    detections.sort_by(|a, b| {
        b.entity_type
            .priority()
            .cmp(&a.entity_type.priority())
            .then_with(|| b.confidence.cmp(&a.confidence))
            .then_with(|| b.span.len().cmp(&a.span.len()))
            .then_with(|| a.span.start.cmp(&b.span.start))
            .then_with(|| a.detector_id.cmp(&b.detector_id))
            .then_with(|| Ordering::Equal)
    });

    // Disjoint accepted intervals indexed by `start -> end` for O(log k) overlap queries.
    let mut accepted_intervals: BTreeMap<usize, usize> = BTreeMap::new();
    let mut accepted: Vec<Detection> = Vec::with_capacity(detections.len());

    for candidate in detections {
        let start = candidate.span.start;
        let end = candidate.span.end;

        let overlaps_prev = accepted_intervals
            .range(..=start)
            .next_back()
            .is_some_and(|(_, &prev_end)| prev_end > start);

        let overlaps_next = accepted_intervals
            .range(start..)
            .next()
            .is_some_and(|(&next_start, _)| next_start < end);

        if !overlaps_prev && !overlaps_next {
            accepted_intervals.insert(start, end);
            accepted.push(candidate);
        }
    }

    accepted.sort_by_key(|d| d.span.start);
    accepted
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::types::{Confidence, EntityType, Span};

    #[test]
    fn higher_priority_entity_wins_overlap() {
        // Simulates a numeric email local-part overlapping a document detection.
        let email = Detection::new(
            EntityType::Email,
            Span { start: 0, end: 22 },
            Confidence::High,
            "builtin.email",
        );
        let doc = Detection::new(
            EntityType::DocumentId,
            Span { start: 0, end: 10 },
            Confidence::High,
            "builtin.document_id",
        );

        let resolved = resolve_overlaps(vec![doc, email.clone()]);
        assert_eq!(resolved, vec![email]);
    }

    #[test]
    fn deduplicates_identical_spans_keeping_highest_confidence() {
        let medium = Detection::new(
            EntityType::DocumentId,
            Span { start: 4, end: 13 },
            Confidence::Medium,
            "builtin.document_id",
        );
        let high = Detection::new(
            EntityType::DocumentId,
            Span { start: 4, end: 13 },
            Confidence::High,
            "builtin.document_id",
        );

        let resolved = resolve_overlaps(vec![medium, high.clone()]);
        assert_eq!(resolved, vec![high]);
    }

    #[test]
    fn longer_span_wins_on_equal_priority_and_confidence() {
        let short = Detection::new(
            EntityType::Phone,
            Span { start: 3, end: 15 },
            Confidence::High,
            "builtin.phone",
        );
        let long = Detection::new(
            EntityType::Phone,
            Span { start: 0, end: 15 },
            Confidence::High,
            "builtin.phone",
        );

        let resolved = resolve_overlaps(vec![short, long.clone()]);
        assert_eq!(resolved, vec![long]);
    }

    #[test]
    fn output_is_sorted_by_start_offset_and_non_overlapping() {
        let second = Detection::new(
            EntityType::Email,
            Span { start: 20, end: 40 },
            Confidence::High,
            "builtin.email",
        );
        let first = Detection::new(
            EntityType::IpAddress,
            Span { start: 5, end: 15 },
            Confidence::High,
            "builtin.ip",
        );

        let resolved = resolve_overlaps(vec![second.clone(), first.clone()]);
        assert_eq!(resolved, vec![first, second]);
    }
}

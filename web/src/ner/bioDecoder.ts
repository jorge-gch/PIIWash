/**
 * BIO tag decoder and sliding-window merger for transformer NER logits.
 *
 * Converts raw ONNX `[1, seq_len, num_labels]` logits into clean, UTF-16-aligned
 * `ExternalDetectionInput` spans ready for `PiiWashSession::analyze_with_external`.
 */

import type { Confidence, EntityType, ExternalDetectionInput } from '../types/piiwash';
import type { EncodedWindow } from './wordpiece';

export interface NerCategoryFilter {
  person: boolean;
  organization: boolean;
  location: boolean;
}

export const DEFAULT_NER_CATEGORIES: NerCategoryFilter = {
  person: true,
  organization: true,
  location: true,
};

export interface BioDecodeOptions {
  minConfidence: number;
  categories: NerCategoryFilter;
  detectorId?: string;
}

export interface ScoredEntityCandidate {
  entity_type: EntityType;
  start_utf16: number;
  end_utf16: number;
  score: number;
  detector_id: string;
}

interface ParsedLabel {
  prefix: 'B' | 'I' | 'O';
  entityType: EntityType | null;
}

/**
 * Parses `id2label` from a Hugging Face `config.json` string or object.
 */
export function parseId2Label(configSource: string | Record<string, unknown>): Record<number, string> {
  const parsed =
    typeof configSource === 'string'
      ? (JSON.parse(configSource) as Record<string, unknown>)
      : configSource;
  const rawMap = parsed.id2label as Record<string, string> | undefined;
  if (!rawMap || typeof rawMap !== 'object') {
    throw new Error('Invalid NER config.json: missing id2label map');
  }
  const result: Record<number, string> = {};
  for (const [key, label] of Object.entries(rawMap)) {
    const idx = Number(key);
    if (Number.isInteger(idx) && typeof label === 'string') {
      result[idx] = label;
    }
  }
  if (Object.keys(result).length === 0) {
    throw new Error('Empty id2label map in NER config.json');
  }
  return result;
}

function parseBioLabel(rawLabel: string): ParsedLabel {
  const normalized = rawLabel.trim().toUpperCase();
  if (normalized === 'O' || normalized === '0') {
    return { prefix: 'O', entityType: null };
  }

  let prefix: 'B' | 'I' = 'B';
  let tag = normalized;

  if (normalized.startsWith('B-') || normalized.startsWith('S-') || normalized.startsWith('U-')) {
    prefix = 'B';
    tag = normalized.slice(2);
  } else if (normalized.startsWith('I-') || normalized.startsWith('E-') || normalized.startsWith('L-')) {
    prefix = 'I';
    tag = normalized.slice(2);
  }

  switch (tag) {
    case 'PER':
    case 'PERSON':
    case 'PERSONA':
      return { prefix, entityType: 'person' };
    case 'ORG':
    case 'ORGANIZATION':
    case 'ORGANIZACION':
      return { prefix, entityType: 'organization' };
    case 'LOC':
    case 'LOCATION':
    case 'GPE':
    case 'UBICACION':
      return { prefix, entityType: 'location' };
    default:
      return { prefix: 'O', entityType: null };
  }
}

function isCategoryEnabled(entityType: EntityType, categories: NerCategoryFilter): boolean {
  if (entityType === 'person') return categories.person;
  if (entityType === 'organization') return categories.organization;
  if (entityType === 'location') return categories.location;
  return false;
}

function topSoftmaxLabel(
  logits: Float32Array | number[],
  rowOffset: number,
  numLabels: number,
): { labelIndex: number; probability: number } {
  let maxLogit = -Infinity;
  let bestIdx = 0;

  for (let j = 0; j < numLabels; j += 1) {
    const val = logits[rowOffset + j];
    if (val > maxLogit) {
      maxLogit = val;
      bestIdx = j;
    }
  }

  let sumExp = 0;
  for (let j = 0; j < numLabels; j += 1) {
    sumExp += Math.exp(logits[rowOffset + j] - maxLogit);
  }

  const probability = sumExp > 0 ? Math.exp(logits[rowOffset + bestIdx] - maxLogit) / sumExp : 0;
  return { labelIndex: bestIdx, probability };
}

function trimEdgeNoise(
  text: string,
  startUtf16: number,
  endUtf16: number,
): { start: number; end: number } | null {
  let s = startUtf16;
  let e = endUtf16;
  const trimPattern = /^[\s.,;:!?()[\]{}"'«»¿¡]+|[\s.,;:!?()[\]{}"'«»¿¡]+$/g;

  while (s < e && trimPattern.test(text[s])) {
    trimPattern.lastIndex = 0;
    s += 1;
  }
  while (e > s && trimPattern.test(text[e - 1])) {
    trimPattern.lastIndex = 0;
    e -= 1;
  }

  if (s >= e) return null;
  const slice = text.slice(s, e);
  // Skip single-character noisy predictions (e.g. stray initials or articles).
  if (slice.length < 2) return null;
  return { start: s, end: e };
}

export function scoreToConfidence(score: number): Confidence {
  if (score >= 0.88) return 'high';
  if (score >= 0.72) return 'medium';
  return 'low';
}

/**
 * Decodes BIO predictions for a single encoded window into scored entity spans.
 */
export function decodeBioLogits(
  text: string,
  window: EncodedWindow,
  logits: Float32Array | number[],
  numLabels: number,
  id2label: Record<number, string>,
  options: BioDecodeOptions,
): ScoredEntityCandidate[] {
  const detectorId = options.detectorId ?? 'ner.onnx';
  const candidates: ScoredEntityCandidate[] = [];

  let active: {
    entityType: EntityType;
    startUtf16: number;
    endUtf16: number;
    scoreSum: number;
    tokenCount: number;
  } | null = null;

  const flushActive = () => {
    if (!active) return;
    const avgScore = active.scoreSum / active.tokenCount;
    const trimmed = trimEdgeNoise(text, active.startUtf16, active.endUtf16);
    if (
      trimmed &&
      avgScore >= options.minConfidence &&
      isCategoryEnabled(active.entityType, options.categories)
    ) {
      candidates.push({
        entity_type: active.entityType,
        start_utf16: trimmed.start,
        end_utf16: trimmed.end,
        score: avgScore,
        detector_id: detectorId,
      });
    }
    active = null;
  };

  for (let i = 0; i < window.tokens.length; i += 1) {
    const tok = window.tokens[i];
    if (tok.isSpecial || tok.startUtf16 >= tok.endUtf16) {
      flushActive();
      continue;
    }

    const { labelIndex, probability } = topSoftmaxLabel(logits, i * numLabels, numLabels);
    const parsed = parseBioLabel(id2label[labelIndex] ?? 'O');

    // Continuation subword (`##...`) always stays attached to the currently open word entity
    // if one is active, avoiding split words like `Pér` + `##ez`.
    if (tok.isSubword && active && tok.startUtf16 === active.endUtf16) {
      active.endUtf16 = tok.endUtf16;
      if (parsed.entityType === active.entityType) {
        active.scoreSum += probability;
        active.tokenCount += 1;
      }
      continue;
    }

    if (parsed.entityType === null) {
      flushActive();
      continue;
    }

    if (
      parsed.prefix === 'I' &&
      active &&
      active.entityType === parsed.entityType &&
      tok.startUtf16 >= active.endUtf16
    ) {
      active.endUtf16 = tok.endUtf16;
      active.scoreSum += probability;
      active.tokenCount += 1;
    } else {
      flushActive();
      active = {
        entityType: parsed.entityType,
        startUtf16: tok.startUtf16,
        endUtf16: tok.endUtf16,
        scoreSum: probability,
        tokenCount: 1,
      };
    }
  }

  flushActive();
  return candidates;
}

/**
 * Merges and deduplicates entity candidates across overlapping sliding windows.
 * Higher confidence score wins, breaking ties by longer span.
 */
export function mergeWindowDetections(
  candidates: ScoredEntityCandidate[],
): ExternalDetectionInput[] {
  const ranked = [...candidates].sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const lenDiff = b.end_utf16 - b.start_utf16 - (a.end_utf16 - a.start_utf16);
    if (lenDiff !== 0) return lenDiff;
    return a.start_utf16 - b.start_utf16;
  });

  const accepted: ScoredEntityCandidate[] = [];

  for (const cand of ranked) {
    const overlaps = accepted.some(
      (ex) => ex.start_utf16 < cand.end_utf16 && cand.start_utf16 < ex.end_utf16,
    );
    if (!overlaps) {
      accepted.push(cand);
    }
  }

  accepted.sort((a, b) => a.start_utf16 - b.start_utf16);

  return accepted.map((item) => ({
    entity_type: item.entity_type,
    start_utf16: item.start_utf16,
    end_utf16: item.end_utf16,
    confidence: scoreToConfidence(item.score),
    detector_id: item.detector_id,
  }));
}

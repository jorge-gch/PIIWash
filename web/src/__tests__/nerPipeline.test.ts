import { describe, expect, it } from 'vitest';
import {
  DEFAULT_NER_CATEGORIES,
  decodeBioLogits,
  mergeWindowDetections,
  parseId2Label,
} from '../ner/bioDecoder';
import { WordPieceTokenizer } from '../ner/wordpiece';

const SYNTHETIC_VOCAB = [
  '[PAD]',
  '[UNK]',
  '[CLS]',
  '[SEP]',
  'El',
  'cliente',
  'Juan',
  'Pé',
  '##rez',
  'trabaja',
  'en',
  'Acme',
  'Corp',
  'Bogotá',
  '.',
  '(',
  ')',
  'palabra',
].join('\n');

const ID2LABEL = parseId2Label({
  id2label: {
    '0': 'O',
    '1': 'B-PER',
    '2': 'I-PER',
    '3': 'B-ORG',
    '4': 'I-ORG',
    '5': 'B-LOC',
    '6': 'I-LOC',
  },
});

function buildLogits(seqLen: number, assignments: Record<number, { label: number; logit: number }>): Float32Array {
  const numLabels = 7;
  const arr = new Float32Array(seqLen * numLabels);
  for (let i = 0; i < seqLen; i += 1) {
    // Default strong 'O' prediction
    arr[i * numLabels] = 6.0;
    const override = assignments[i];
    if (override) {
      arr[i * numLabels] = 0.0;
      arr[i * numLabels + override.label] = override.logit;
    }
  }
  return arr;
}

describe('Local NER WordPiece tokenizer & BIO decoder', () => {
  it('tokenizes Spanish cased text with accents and emojis preserving exact UTF-16 offsets', () => {
    const tokenizer = WordPieceTokenizer.fromText(SYNTHETIC_VOCAB);
    const text = '🌳 El cliente Juan Pérez trabaja en Acme Corp (Bogotá).';
    const tokens = tokenizer.tokenizeWithOffsets(text);

    // Check emoji fallback to [UNK] without splitting surrogate pair
    expect(text.slice(tokens[0].startUtf16, tokens[0].endUtf16)).toBe('🌳');
    expect(tokens[0].tokenId).toBe(tokenizer.unkId);

    // Check WordPiece subword split `Pé` + `##rez` preserves exact UTF-16 boundaries
    const slices = tokens.map((t) => text.slice(t.startUtf16, t.endUtf16));
    expect(slices).toContain('Juan');
    expect(slices).toContain('Pé');
    expect(slices).toContain('##rez'.slice(2));
    expect(slices).toContain('Bogotá');
  });

  it('decodes BIO logits merging subwords and multi-word entities accurately', () => {
    const tokenizer = WordPieceTokenizer.fromText(SYNTHETIC_VOCAB);
    const text = '🌳 El cliente Juan Pérez trabaja en Acme Corp (Bogotá).';
    const [window] = tokenizer.encodeWindows(text, 64, 16);

    // Token indices inside window (0 is [CLS]):
    // 1: 🌳, 2: El, 3: cliente, 4: Juan, 5: Pé, 6: ##rez, 7: trabaja, 8: en, 9: Acme, 10: Corp, 11: (, 12: Bogotá, 13: ), 14: .
    const logits = buildLogits(window.tokens.length, {
      4: { label: 1, logit: 7.0 }, // B-PER "Juan"
      5: { label: 2, logit: 7.0 }, // I-PER "Pé"
      6: { label: 0, logit: 2.0 }, // ##rez (even if noisy O, stays attached to word "Pérez"!)
      9: { label: 3, logit: 4.5 }, // B-ORG "Acme"
      10: { label: 4, logit: 4.5 }, // I-ORG "Corp"
      12: { label: 5, logit: 3.0 }, // B-LOC "Bogotá"
    });

    const decoded = decodeBioLogits(text, window, logits, 7, ID2LABEL, {
      minConfidence: 0.6,
      categories: DEFAULT_NER_CATEGORIES,
    });
    const merged = mergeWindowDetections(decoded);

    expect(merged).toHaveLength(3);
    expect(merged.map((d) => [d.entity_type, text.slice(d.start_utf16, d.end_utf16)])).toEqual([
      ['person', 'Juan Pérez'],
      ['organization', 'Acme Corp'],
      ['location', 'Bogotá'],
    ]);
    expect(merged[0].confidence).toBe('high');
  });

  it('splits long documents into overlapping sliding windows and deduplicates entities', () => {
    const tokenizer = WordPieceTokenizer.fromText(SYNTHETIC_VOCAB);
    const prefix = Array.from({ length: 18 }, () => 'palabra').join(' ');
    const text = `${prefix} Juan Pérez ${prefix}`;

    // Small window size (maxSeqLen = 16, stride = 6) forces multiple overlapping windows
    // where "Juan Pérez" appears across window boundaries.
    const windows = tokenizer.encodeWindows(text, 16, 6);
    expect(windows.length).toBeGreaterThan(2);

    const allCandidates = [];
    for (const win of windows) {
      const assignments: Record<number, { label: number; logit: number }> = {};
      for (let i = 0; i < win.tokens.length; i += 1) {
        const tok = win.tokens[i];
        const piece = text.slice(tok.startUtf16, tok.endUtf16);
        if (piece === 'Juan') assignments[i] = { label: 1, logit: 6.5 };
        if (piece === 'Pé' || piece === 'rez') assignments[i] = { label: 2, logit: 6.5 };
      }
      const logits = buildLogits(win.tokens.length, assignments);
      allCandidates.push(
        ...decodeBioLogits(text, win, logits, 7, ID2LABEL, {
          minConfidence: 0.6,
          categories: DEFAULT_NER_CATEGORIES,
        }),
      );
    }

    const merged = mergeWindowDetections(allCandidates);
    expect(merged).toHaveLength(1);
    expect(text.slice(merged[0].start_utf16, merged[0].end_utf16)).toBe('Juan Pérez');
  });

  it('respects category filters and parses tokenizer.json format', () => {
    const jsonVocab = JSON.stringify({
      model: { vocab: { '[PAD]': 0, '[UNK]': 1, '[CLS]': 2, '[SEP]': 3, Bogotá: 4 } },
    });
    const tokenizer = WordPieceTokenizer.fromText(jsonVocab);
    expect(tokenizer.vocabSize).toBe(5);

    const text = 'Bogotá';
    const [win] = tokenizer.encodeWindows(text, 16, 4);
    const logits = buildLogits(win.tokens.length, { 1: { label: 5, logit: 6.0 } });

    const filtered = decodeBioLogits(text, win, logits, 7, ID2LABEL, {
      minConfidence: 0.6,
      categories: { person: true, organization: true, location: false },
    });
    expect(filtered).toHaveLength(0);
  });
});

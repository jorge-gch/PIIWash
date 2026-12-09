/**
 * Pure TypeScript cased WordPiece tokenizer with exact UTF-16 offset tracking
 * and overlapping sliding-window encoding for transformer NER models (BERT / DistilBERT).
 *
 * Preserves capitalization and Spanish diacritics (`Juan Pérez`, `Bogotá`) and
 * never makes network calls.
 */

export interface TokenOffset {
  tokenId: number;
  startUtf16: number;
  endUtf16: number;
  isSubword: boolean;
  isSpecial: boolean;
}

export interface EncodedWindow {
  inputIds: BigInt64Array;
  attentionMask: BigInt64Array;
  tokenTypeIds: BigInt64Array;
  tokens: TokenOffset[];
}

interface RawWord {
  text: string;
  startUtf16: number;
  endUtf16: number;
}

const MAX_INPUT_CHARS_PER_WORD = 100;

function isWhitespaceCodePoint(cp: number): boolean {
  return (
    cp === 0x20 ||
    cp === 0x09 ||
    cp === 0x0a ||
    cp === 0x0d ||
    cp === 0x0c ||
    cp === 0x0b ||
    cp === 0xa0 ||
    cp === 0x2000 ||
    (cp >= 0x2001 && cp <= 0x200b) ||
    cp === 0x3000
  );
}

function isControlCodePoint(cp: number): boolean {
  if (cp === 0x09 || cp === 0x0a || cp === 0x0d) return false;
  return (cp >= 0x00 && cp <= 0x1f) || (cp >= 0x7f && cp <= 0x9f) || cp === 0xfffd;
}

function isPunctuationCodePoint(cp: number): boolean {
  if (
    (cp >= 33 && cp <= 47) ||
    (cp >= 58 && cp <= 64) ||
    (cp >= 91 && cp <= 96) ||
    (cp >= 123 && cp <= 126)
  ) {
    return true;
  }
  const ch = String.fromCodePoint(cp);
  return /\p{P}/u.test(ch);
}

function isCjkCodePoint(cp: number): boolean {
  return (
    (cp >= 0x4e00 && cp <= 0x9fff) ||
    (cp >= 0x3400 && cp <= 0x4dbf) ||
    (cp >= 0x20000 && cp <= 0x2a6df) ||
    (cp >= 0xf900 && cp <= 0xfaff)
  );
}

/**
 * Splits `text` into BERT-style pre-tokens while preserving exact UTF-16 code unit spans.
 */
function basicTokenizeCased(text: string): RawWord[] {
  const words: RawWord[] = [];
  let currentStart = -1;
  let i = 0;

  const flush = (endIdx: number) => {
    if (currentStart !== -1 && endIdx > currentStart) {
      words.push({
        text: text.slice(currentStart, endIdx),
        startUtf16: currentStart,
        endUtf16: endIdx,
      });
    }
    currentStart = -1;
  };

  while (i < text.length) {
    const cp = text.codePointAt(i);
    if (cp === undefined) break;
    const step = cp > 0xffff ? 2 : 1;

    if (isWhitespaceCodePoint(cp) || isControlCodePoint(cp)) {
      flush(i);
    } else if (isPunctuationCodePoint(cp) || isCjkCodePoint(cp)) {
      flush(i);
      words.push({
        text: text.slice(i, i + step),
        startUtf16: i,
        endUtf16: i + step,
      });
    } else if (currentStart === -1) {
      currentStart = i;
    }

    i += step;
  }

  flush(text.length);
  return words;
}

export class WordPieceTokenizer {
  private readonly vocab: Map<string, number>;
  readonly clsId: number;
  readonly sepId: number;
  readonly unkId: number;
  readonly padId: number;

  constructor(vocab: Map<string, number>) {
    this.vocab = vocab;
    this.clsId = vocab.get('[CLS]') ?? 101;
    this.sepId = vocab.get('[SEP]') ?? 102;
    this.unkId = vocab.get('[UNK]') ?? 100;
    this.padId = vocab.get('[PAD]') ?? 0;
  }

  /**
   * Parses either a Hugging Face `vocab.txt` (one token per line) or `tokenizer.json`
   * containing `model.vocab`.
   */
  static fromText(rawContent: string): WordPieceTokenizer {
    const trimmed = rawContent.trimStart();
    if (trimmed.startsWith('{')) {
      const parsed = JSON.parse(rawContent) as {
        model?: { vocab?: Record<string, number> };
      };
      const vocabObj = parsed.model?.vocab;
      if (!vocabObj || typeof vocabObj !== 'object') {
        throw new Error('Invalid tokenizer.json: missing model.vocab dictionary');
      }
      const map = new Map<string, number>();
      for (const [token, id] of Object.entries(vocabObj)) {
        if (typeof id === 'number') {
          map.set(token, id);
        }
      }
      if (map.size === 0) {
        throw new Error('Empty vocabulary in tokenizer.json');
      }
      return new WordPieceTokenizer(map);
    }

    const lines = rawContent.split(/\r?\n/);
    const map = new Map<string, number>();
    let idx = 0;
    for (const line of lines) {
      if (line.length === 0 && idx === lines.length - 1) continue;
      map.set(line, idx);
      idx += 1;
    }
    if (map.size === 0) {
      throw new Error('Empty vocab.txt file');
    }
    return new WordPieceTokenizer(map);
  }

  get vocabSize(): number {
    return this.vocab.size;
  }

  /**
   * Tokenizes `text` into WordPiece subwords with exact UTF-16 character spans.
   */
  tokenizeWithOffsets(text: string): TokenOffset[] {
    const rawWords = basicTokenizeCased(text);
    const result: TokenOffset[] = [];

    for (const word of rawWords) {
      if (word.text.length > MAX_INPUT_CHARS_PER_WORD) {
        result.push({
          tokenId: this.unkId,
          startUtf16: word.startUtf16,
          endUtf16: word.endUtf16,
          isSubword: false,
          isSpecial: false,
        });
        continue;
      }

      const subTokens: TokenOffset[] = [];
      let start = 0;
      let failed = false;

      while (start < word.text.length) {
        let end = word.text.length;
        let matchedId: number | undefined;

        while (start < end) {
          const piece = word.text.slice(start, end);
          const candidate = start > 0 ? `##${piece}` : piece;
          const id = this.vocab.get(candidate);
          if (id !== undefined) {
            matchedId = id;
            break;
          }
          // Step back by full Unicode code point to avoid splitting UTF-16 surrogate pairs.
          const prevCharCode = word.text.charCodeAt(end - 1);
          const isLowSurrogate = prevCharCode >= 0xdc00 && prevCharCode <= 0xdfff;
          end -= isLowSurrogate && end - 2 >= start ? 2 : 1;
        }

        if (matchedId === undefined) {
          failed = true;
          break;
        }

        subTokens.push({
          tokenId: matchedId,
          startUtf16: word.startUtf16 + start,
          endUtf16: word.startUtf16 + end,
          isSubword: start > 0,
          isSpecial: false,
        });
        start = end;
      }

      if (failed || subTokens.length === 0) {
        result.push({
          tokenId: this.unkId,
          startUtf16: word.startUtf16,
          endUtf16: word.endUtf16,
          isSubword: false,
          isSpecial: false,
        });
      } else {
        result.push(...subTokens);
      }
    }

    return result;
  }

  /**
   * Encodes `text` into one or more overlapping windows bounded by `maxSeqLen`
   * (including `[CLS]` and `[SEP]`), ready to feed into ONNX Runtime Web tensors.
   */
  encodeWindows(text: string, maxSeqLen = 512, stride = 64): EncodedWindow[] {
    const allTokens = this.tokenizeWithOffsets(text);
    if (allTokens.length === 0) {
      return [];
    }

    const contentBudget = Math.max(8, maxSeqLen - 2);
    const effectiveStride = Math.min(stride, Math.floor(contentBudget / 2));
    const step = Math.max(1, contentBudget - effectiveStride);

    const windows: EncodedWindow[] = [];
    let offset = 0;

    while (offset < allTokens.length) {
      const slice = allTokens.slice(offset, offset + contentBudget);
      const seqLen = slice.length + 2;

      const inputIds = new BigInt64Array(seqLen);
      const attentionMask = new BigInt64Array(seqLen);
      const tokenTypeIds = new BigInt64Array(seqLen);
      const tokens: TokenOffset[] = [];

      // [CLS]
      inputIds[0] = BigInt(this.clsId);
      attentionMask[0] = 1n;
      tokenTypeIds[0] = 0n;
      tokens.push({
        tokenId: this.clsId,
        startUtf16: 0,
        endUtf16: 0,
        isSubword: false,
        isSpecial: true,
      });

      for (let i = 0; i < slice.length; i += 1) {
        const tok = slice[i];
        inputIds[i + 1] = BigInt(tok.tokenId);
        attentionMask[i + 1] = 1n;
        tokenTypeIds[i + 1] = 0n;
        tokens.push(tok);
      }

      // [SEP]
      inputIds[seqLen - 1] = BigInt(this.sepId);
      attentionMask[seqLen - 1] = 1n;
      tokenTypeIds[seqLen - 1] = 0n;
      tokens.push({
        tokenId: this.sepId,
        startUtf16: 0,
        endUtf16: 0,
        isSubword: false,
        isSpecial: true,
      });

      windows.push({ inputIds, attentionMask, tokenTypeIds, tokens });

      if (offset + contentBudget >= allTokens.length) {
        break;
      }
      offset += step;
    }

    return windows;
  }
}

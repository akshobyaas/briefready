/**
 * Text normalisation used to compare quotes with the client's text.
 * Folds letter case, curly quotes/apostrophes, dashes and emoji, and collapses whitespace,
 * while keeping a map back to positions in the original text (for highlighting).
 */

const EMOJI_RE = /[\p{Extended_Pictographic}\u{1F3FB}-\u{1F3FF}\u{1F1E6}-\u{1F1FF}️︎‍⃣]/u;
const WHITESPACE_RE = /\s/u;

const FOLD: Record<string, string> = {
  '‘': "'", '’': "'", '‚': "'", '‛': "'", '′': "'", '´': "'", '`': "'",
  '“': '"', '”': '"', '„': '"', '‟': '"', '″': '"', '«': '"', '»': '"',
  '–': '-', '—': '-', '‒': '-', '−': '-', '‑': '-',
};

function foldChar(ch: string): string {
  const nfkc = ch.normalize('NFKC').toLowerCase();
  let out = '';
  for (const c of nfkc) out += FOLD[c] ?? c;
  return out;
}

export interface NormalizedText {
  norm: string;
  /** map[i] = index in the original text of the character that produced norm[i]. */
  map: number[];
}

export function normalizeWithMap(text: string): NormalizedText {
  let norm = '';
  const map: number[] = [];
  let pendingSpace = -1;
  let i = 0;
  for (const ch of text) {
    const idx = i;
    i += ch.length;
    if (WHITESPACE_RE.test(ch) || EMOJI_RE.test(ch)) {
      if (norm.length > 0 && pendingSpace < 0) pendingSpace = idx;
      continue;
    }
    const out = foldChar(ch);
    if (!out) continue;
    if (pendingSpace >= 0) {
      norm += ' ';
      map.push(pendingSpace);
      pendingSpace = -1;
    }
    norm += out;
    for (let k = 0; k < out.length; k++) map.push(idx);
  }
  return { norm, map };
}

export function normalize(text: string): string {
  return normalizeWithMap(text).norm;
}

export interface Span {
  start: number;
  end: number;
}

function spanFromNorm(text: string, n: NormalizedText, at: number, len: number): Span {
  const start = n.map[at];
  const lastIdx = n.map[at + len - 1];
  const lastCp = text.codePointAt(lastIdx) ?? 0;
  return { start, end: lastIdx + (lastCp > 0xffff ? 2 : 1) };
}

/** Find the first place `quote` appears in `text` after normalisation. */
export function findQuote(text: string, quote: string): Span | null {
  const q = normalize(quote);
  if (!q) return null;
  const n = normalizeWithMap(text);
  const at = n.norm.indexOf(q);
  if (at < 0) return null;
  return spanFromNorm(text, n, at, q.length);
}

/** Find every occurrence of `quote` in `text` after normalisation. */
export function findAllQuotes(text: string, quote: string): Span[] {
  const q = normalize(quote);
  if (!q) return [];
  const n = normalizeWithMap(text);
  const spans: Span[] = [];
  let at = n.norm.indexOf(q);
  while (at >= 0) {
    spans.push(spanFromNorm(text, n, at, q.length));
    at = n.norm.indexOf(q, at + q.length);
  }
  return spans;
}

export function quoteAppearsIn(text: string, quote: string): boolean {
  const q = normalize(quote);
  return q.length > 0 && normalize(text).includes(q);
}

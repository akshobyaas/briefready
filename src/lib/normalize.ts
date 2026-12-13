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

const MARK_RE = /\p{M}/u;

/** Characters with the combining marks that follow them ("e" + "\u0301"), so NFKC can compose them. */
function* clusters(text: string): Generator<[string, number]> {
  let cur = '';
  let curIdx = 0;
  let i = 0;
  for (const ch of text) {
    if (cur && MARK_RE.test(ch) && !WHITESPACE_RE.test(cur) && !EMOJI_RE.test(cur)) cur += ch;
    else {
      if (cur) yield [cur, curIdx];
      cur = ch;
      curIdx = i;
    }
    i += ch.length;
  }
  if (cur) yield [cur, curIdx];
}

export function normalizeWithMap(text: string): NormalizedText {
  let norm = '';
  const map: number[] = [];
  let pendingSpace = -1;
  for (const [ch, idx] of clusters(text)) {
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
  let end = lastIdx + ((text.codePointAt(lastIdx) ?? 0) > 0xffff ? 2 : 1);
  // include combining marks that belong to the last character
  while (end < text.length && MARK_RE.test(String.fromCodePoint(text.codePointAt(end)!))) end += (text.codePointAt(end)! > 0xffff ? 2 : 1);
  return { start, end };
}

const WORD_CHAR = /[\p{L}\p{N}\p{M}]/u;

/**
 * indexOf for a normalised quote in normalised text, matching whole words only: a quote that
 * starts or ends with a letter or digit must not continue a longer word ("log" is not in "blog").
 */
export function indexOfQuote(norm: string, q: string, from = 0): number {
  if (!q) return -1;
  const checkStart = WORD_CHAR.test(q[0]);
  const checkEnd = WORD_CHAR.test(q[q.length - 1]);
  for (let at = norm.indexOf(q, from); at >= 0; at = norm.indexOf(q, at + 1)) {
    if (checkStart && at > 0 && WORD_CHAR.test(norm[at - 1])) continue;
    if (checkEnd && at + q.length < norm.length && WORD_CHAR.test(norm[at + q.length])) continue;
    return at;
  }
  return -1;
}

/** Find the first place `quote` appears in `text` after normalisation. */
export function findQuote(text: string, quote: string): Span | null {
  const q = normalize(quote);
  if (!q) return null;
  const n = normalizeWithMap(text);
  const at = indexOfQuote(n.norm, q);
  if (at < 0) return null;
  return spanFromNorm(text, n, at, q.length);
}

/** Find every occurrence of `quote` in `text` after normalisation. */
export function findAllQuotes(text: string, quote: string): Span[] {
  const q = normalize(quote);
  if (!q) return [];
  const n = normalizeWithMap(text);
  const spans: Span[] = [];
  let at = indexOfQuote(n.norm, q);
  while (at >= 0) {
    spans.push(spanFromNorm(text, n, at, q.length));
    at = indexOfQuote(n.norm, q, at + q.length);
  }
  return spans;
}

export function quoteAppearsIn(text: string, quote: string): boolean {
  const q = normalize(quote);
  return q.length > 0 && indexOfQuote(normalize(text), q) >= 0;
}

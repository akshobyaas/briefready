/** Splitting text into sentences and clauses while keeping positions in the original text. */

export interface Piece {
  text: string;
  start: number;
  end: number;
}

const ABBREVIATIONS = new Set(['dr', 'mr', 'mrs', 'ms', 'st', 'jr', 'sr', 'prof', 'no', 'vs', 'approx', 'e.g', 'i.e', 'rs', 'inr']);

function trimPiece(text: string, start: number, end: number): Piece | null {
  while (start < end && /\s/.test(text[start])) start++;
  while (end > start && /\s/.test(text[end - 1])) end--;
  if (start >= end) return null;
  return { text: text.slice(start, end), start, end };
}

export function splitSentences(text: string): Piece[] {
  const out: Piece[] = [];
  let start = 0;
  const push = (end: number) => {
    const p = trimPiece(text, start, end);
    if (p) out.push(p);
    start = end;
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '\n') {
      push(i);
      start = i + 1;
      continue;
    }
    if (ch === '.' || ch === '!' || ch === '?') {
      let j = i;
      while (j + 1 < text.length && /[.!?]/.test(text[j + 1])) j++;
      const atEnd = j + 1 >= text.length || /\s/.test(text[j + 1]);
      if (!atEnd) continue;
      if (ch === '.') {
        const before = /([\p{L}.]+)$/u.exec(text.slice(start, i));
        if (before && ABBREVIATIONS.has(before[1].toLowerCase())) continue;
      }
      push(j + 1);
      i = j;
    }
  }
  push(text.length);
  return out;
}

/** Split a sentence into clauses at commas (not inside numbers like 18,000), semicolons, colons and brackets. */
export function splitClauses(text: string, sentence: Piece): Piece[] {
  const out: Piece[] = [];
  const re = /[;()[\]]|,(?!\d)|:(?!\d)/g;
  let start = sentence.start;
  const body = text.slice(sentence.start, sentence.end);
  for (const m of body.matchAll(re)) {
    const end = sentence.start + m.index;
    const p = trimPiece(text, start, end);
    if (p) out.push(p);
    start = end + 1;
  }
  const p = trimPiece(text, start, sentence.end);
  if (p) out.push(p);
  // drop trailing sentence punctuation from the last clause
  return out
    .map((c) => {
      let end = c.end;
      while (end > c.start && /[.!?]/.test(text[end - 1])) end--;
      return trimPiece(text, c.start, end);
    })
    .filter((c): c is Piece => c !== null);
}

/** Count words in a string. */
export function wordCount(s: string): number {
  const t = s.trim();
  return t ? t.split(/\s+/).length : 0;
}

/** Capitalise the first letter and drop trailing punctuation. */
export function cap(s: string): string {
  const t = s.trim().replace(/[\s.,;:!?]+$/, '');
  return t.charAt(0).toUpperCase() + t.slice(1);
}

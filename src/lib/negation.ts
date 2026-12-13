/** Negation detection: "no login", "don't need payments", "without a cart". */

const NEGATION_WORDS = new Set([
  'no', 'not', 'never', 'without', 'dont', 'nor', 'none',
  'cant', 'cannot', 'wont', 'shouldnt', 'doesnt', 'didnt', 'isnt', 'arent', 'neednt', 'wouldnt', 'mustnt',
]);

/** True when a single word is a negation word (no, not, don't, dont, without, never, shouldn't...). */
export function isNegationWord(word: string): boolean {
  const w = word
    .toLowerCase()
    .replace(/[‘’ʼ`]/g, "'")
    .replace(/^[^a-z']+|[^a-z']+$/g, '');
  if (!w) return false;
  if (w.endsWith("n't")) return true;
  return NEGATION_WORDS.has(w.replace(/'/g, ''));
}

const CLAUSE_BREAK = /[.!?;:,\n()]/;

/** "is not needed", "are not required", "isn't needed" right after a thing. */
const NEGATION_AFTER_RE =
  /^\s*(?:(?:is|are|was|were|will\s+be|would\s+be)\s+(?:not|never)|(?:is|are|was|were)n['‘’ʼ]?t|won['‘’ʼ]?t\s+be|not)\s+(?:needed|required|necessary|wanted)(?![\p{L}])/iu;

/** When the text right after a thing says it is not needed, returns the length of that phrase. */
export function negationAfter(textAfter: string): number | null {
  const m = NEGATION_AFTER_RE.exec(textAfter);
  return m ? m[0].length : null;
}

/**
 * True when one of the `maxWords` words just before `index` in `text` is a negation word.
 * Looking back stops at a clause break (full stop, comma, colon, new line...).
 */
export function hasNegationBefore(text: string, index: number, maxWords = 3): boolean {
  return negationBefore(text, index, maxWords) !== null;
}

/** Like hasNegationBefore, but returns where the negation word starts (or null). */
export function negationBefore(text: string, index: number, maxWords = 3): number | null {
  let end = index;
  let words = 0;
  while (words < maxWords) {
    // skip whitespace
    let j = end;
    while (j > 0 && /\s/.test(text[j - 1])) j--;
    if (j === 0) return null;
    if (CLAUSE_BREAK.test(text[j - 1])) return null;
    let k = j;
    while (k > 0 && !/\s/.test(text[k - 1]) && !CLAUSE_BREAK.test(text[k - 1])) k--;
    const word = text.slice(k, j);
    if (isNegationWord(word)) return k;
    words++;
    end = k;
    if (k > 0 && CLAUSE_BREAK.test(text[k - 1])) return null;
  }
  return null;
}

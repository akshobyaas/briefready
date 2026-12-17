/** Negation detection: "no login", "don't need payments", "without a cart". */

const NEGATION_WORDS = new Set([
  'no', 'not', 'never', 'without', 'dont', 'nor', 'none',
  'cant', 'cannot', 'wont', 'shouldnt', 'doesnt', 'didnt', 'isnt', 'arent', 'neednt', 'wouldnt', 'mustnt',
  // Hindi / Marathi / Kannada. Not "na" ("add a blog na" is a tag), "nai" ("nai website" is "new
  // website") or "mat" ("yoga mat"): those only count in the phrases of NEGATION_AFTER_RE below.
  'hata', 'nahi', 'nahin', 'nako', 'nakko', 'beda', 'bedi', 'illa', 'bekilla', 'bekagilla',
]);

/** The same in Hindi / Marathi, Kannada, Tamil, Telugu, Malayalam, Bengali and Gujarati script; they come after the thing. */
const NATIVE_NEGATION_RE =
  /(?<![\p{L}\p{M}])(?:नहीं|नही|मत|बिना|नको|न|ना|ಬೇಡ|ಬೇಡಿ|ಇಲ್ಲ|ಬೇಕಿಲ್ಲ|ಬೇಕಾಗಿಲ್ಲ|வேண்டாம்|இல்லை|వద్దు|లేదు|അല്ല|വേണ്ട|ഇല്ല|না|নেই|নয়|નહીં|નથી)(?![\p{L}\p{M}])/u;
/** True when the text has a letter that is not Latin: Hindi, Kannada, Tamil... The rules cannot read it; the AI can. */
export const hasNativeScript = (text: string) => /(?!\p{Script=Latin})\p{L}/u.test(text);

/** The words to look for features in: the quote, or the AI's English line when the quote is in another script. */
export const readable = (p: { quote: string; statement: string }) => (hasNativeScript(p.quote) ? p.statement : p.quote);

/** True when a single word is a negation word (no, not, don't, dont, without, never, shouldn't...). */
export function isNegationWord(word: string): boolean {
  if (NATIVE_NEGATION_RE.test(word)) return true;
  const w = word
    .toLowerCase()
    .replace(/[‘’ʼ`]/g, "'")
    .replace(/^[^a-z']+|[^a-z']+$/g, '');
  if (!w) return false;
  if (w.endsWith("n't")) return true;
  return NEGATION_WORDS.has(w.replace(/'/g, ''));
}

const CLAUSE_BREAK = /[.!?;:,।॥\n()]/;

/** "is not needed", "are not required", "isn't needed" right after a thing. */
const NEGATION_AFTER_RE =
  /^\s*(?:(?:also|too|really|actually|feature|option|part|section|thing|page)\s+)*(?:(?:is|are|was|were|will\s+be|would\s+be)\s+(?:not|never)|(?:is|are|was|were)n['‘’ʼ]?t|won['‘’ʼ]?t\s+be|not)\s+(?:needed|required|necessary|wanted)(?![\p{L}])/iu;

/**
 * Hindi / Marathi / Kannada negation after the thing: "Login wala kuch nahi chahiye", "login mat
 * rakhna", "payment nako", "login beda", "payment option illa", "app beku illa". Up to three filler
 * words ("wala", "kuch", "option"...) may come between the thing and the negation.
 */
const INDIC_NEGATION_AFTER_RE = new RegExp(
  '^\\s*(?:(?:wala|wali|wale|vala|vali|vale|ka|ki|ke|bhi|koi|kuch|kuchh|option|options|feature|features|system|facility|abhi|zaroo?rat|zarurat|jaroo?rat|jarurat|need|ge|u|ondu|enu|yenu)\\s+){0,3}' +
    '(?:(?:nahi|nahin|nai|na)\\s+(?:chahiye|chaiye|chahie|chahte|hona|hoga|rakhna|rakho|dena|do)|nahi|nahin' +
    '|mat\\s+(?:rakho|rakhna|rakhiye|dalo|dalna|daliye|karo|karna|kariye|banao|banana|do|dena|chahiye)' +
    '|nako|nakko|beda|bedi|beku\\s+illa|bekilla|bekagilla|illa' +
    // "payment hata do", "gallery rehne do": take it out, leave it
    '|(?:ko\\s+)?(?:hata|nikal|chhod|chod)\\s*(?:do|dena|dijiye|den)|rehne\\s*(?:do|dena))' +
    '(?:\\s+(?:chahiye|chaiye|hai|he|hoga|ri|guru|re|bhai|yaar))*(?![\\p{L}])',
  'iu',
);

/** "Login - no", "payments no", "Payment: not needed", "Online payments? No." */
const ANSWERED_NO_RE = /^(?:\s*[-–:?]\s*|\s+)(?:(?:no|nope)(?=\s*(?:$|[.,;!\n]))|no\s+need(?![\p{L}])|not\s+(?:needed|required|necessary|wanted)(?![\p{L}]))/iu;

/** When the text right after a thing says it is not needed, returns the length of that phrase. */
export function negationAfter(textAfter: string): number | null {
  const native = /^(?:\s+[\p{L}\p{M}]+){1,3}/u.exec(textAfter);
  const hit = native && hasNativeScript(native[0]) ? NATIVE_NEGATION_RE.exec(native[0]) : null;
  if (hit) return hit.index + hit[0].length;
  const m = ANSWERED_NO_RE.exec(textAfter) ?? NEGATION_AFTER_RE.exec(textAfter) ?? INDIC_NEGATION_AFTER_RE.exec(textAfter);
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

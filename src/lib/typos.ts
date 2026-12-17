/**
 * Small spelling mistakes in the words the rules look for ("webiste", "appoinments", "bussiness"). The
 * rules read a corrected copy; quotes are always cut from the client's own text. Pure functions.
 */

const VOCAB = [
  'website', 'websites', 'business', 'appointment', 'appointments', 'booking', 'bookings', 'payment', 'payments', 'gallery', 'contact',
  'shopping', 'instagram', 'whatsapp', 'reservation', 'reservations', 'calendar', 'catalogue', 'enquiry', 'deadline', 'revision',
  'revisions', 'budget', 'restaurant', 'portfolio', 'professional', 'testimonials',
];
/** Real words that look like a misspelling of one of the words above. */
const REAL = new Set([
  'contract', 'contracts', 'contacts', 'contacted', 'looking', 'cooking', 'banking', 'backing', 'hooking', 'budged', 'budgets', 'division',
  'divisions', 'businesses', 'enquire', 'inquiry', 'catalog', 'catalogues', 'calendars', 'galleries', 'restaurants', 'stopping', 'shipping',
  'chopping', 'reservation', 'profession', 'professionals', 'portfolios', 'context', 'content', 'compact', 'headline', 'revising', 'pavement', 'pavements',
  'website', 'websites',
]);
/** Short forms typed in chats. */
const SHORT: Record<string, string> = { ppl: 'people', shud: 'should', shld: 'should', cud: 'could', wud: 'would', pgs: 'pages', pg: 'page', appt: 'appointment', appts: 'appointments' };

/** Edit distance where swapping two neighbouring letters counts as one change. */
export function distance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  return d[a.length][b.length];
}

/** True when two words are the same apart from a small spelling mistake. */
export function nearlySame(a: string, b: string): boolean {
  if (a === b) return true;
  if (a[0] !== b[0] || Math.abs(a.length - b.length) > 2 || Math.min(a.length, b.length) < 5) return false;
  // two letters off only in long words: "patients" is not "payments"
  return distance(a, b) <= (Math.min(a.length, b.length) >= 10 ? 2 : 1);
}

function correct(word: string): string | null {
  const w = word.toLowerCase();
  if (SHORT[w]) return SHORT[w];
  if (w.length < 6 || REAL.has(w) || VOCAB.includes(w)) return null;
  return VOCAB.filter((v) => nearlySame(w, v)).sort((a, b) => distance(w, a) - distance(w, b))[0] ?? null;
}

export interface Corrected {
  text: string;
  /** Where a span of the corrected text is in the original. */
  toOriginal: (start: number, end: number) => { start: number; end: number };
}

/** A copy of the text with the spelling of the known words corrected, and the way back to the original. */
export function fixTypos(original: string): Corrected {
  const edits: { at: number; from: number; to: number }[] = [];
  let shift = 0;
  const text = original.replace(/[A-Za-z]+/g, (w, at: number) => {
    const c = correct(w);
    if (!c) return w;
    const out = /^[A-Z]/.test(w) ? c[0].toUpperCase() + c.slice(1) : c;
    edits.push({ at: at + shift, from: out.length, to: w.length });
    shift += out.length - w.length;
    return out;
  });
  const back = (pos: number, isEnd: boolean): number => {
    let delta = 0;
    for (const e of edits) {
      if (pos >= e.at + e.from) delta += e.to - e.from;
      else if (pos > e.at) return e.at + delta + (isEnd ? e.to : 0);
      else break;
    }
    return pos + delta;
  };
  return { text, toOriginal: (start, end) => ({ start: back(start, false), end: back(end, true) }) };
}

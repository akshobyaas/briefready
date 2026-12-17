/**
 * Finds what the client takes out of the job: "skip the gallery for now, we will add it later", "leave
 * the blog out", "chat not now", "we will add a map later". Pure functions; the caller says where the
 * features and pages are, so this file only knows the words around them.
 */

import { isNegationWord } from './negation';
import { splitClauses, type Piece } from './text';

/** A feature or page named in the text. */
export interface Thing {
  start: number;
  end: number;
  /** "Gallery", "Contact page". */
  name: string;
  page?: boolean;
}

export interface Drop {
  start: number;
  end: number;
  things: Thing[];
  /** later: the client plans it for a later phase; now: only "for now"; never: simply not wanted. */
  when: 'later' | 'now' | 'never';
}

const END = '(?![\\p{L}\\p{N}])';
const START = '(?<![\\p{L}\\p{N}])';
const re = (src: string, flags = 'iu') => new RegExp(src, flags);

const VERB_RE = re(`${START}(?:skip|leave\\s+out|leave|take\\s+out|take|keep|drop|remove|exclude|get\\s+rid\\s+of)${END}`, 'giu');
/** These verbs drop something only with a word after it: "leave the blog out", "leave the blog for now". */
const NEEDS_OUT = /^(?:leave|take|keep)$/i;
/** Words that may stand between the start of the clause and the verb ("Actually, I think we can skip ..."). */
const LEAD_RE = re(
  `^(?:(?:actually|ok|okay|and|also|but|so|then|please|pls|kindly|let['’]?s|let\\s+us|we|i|you|can|could|should|will|would|like|want|need|to|for|now|think|just|better|sorry|hi|maam|sir)${END}[\\s,]*|['’](?:ll|d)\\s+)*$`,
);
const LEAD_AND_RE = /(?:^|\s)(?:and|but|so|then|please)\s+(?:please\s+|also\s+|just\s+)?$/i;
/** Somebody using the site: "customers can remove orders" is a feature, not something dropped. */
const ACTOR_RE = re(`${START}(?:customers?|users?|people|visitors?|members?|clients?|guests?|patients?|students?|parents?|they|staff|admins?|able\\s+to|option\\s+to|button\\s+to|allow|let\\s+them)${END}`);
/** "add and remove bookings" is what an admin does. */
const EDIT_PAIR_RE = /(?:^|\s)(?:add|edit|update|create|change|view|manage)\s*(?:,|\/|and|or)\s*$/i;
const HEDGE_RE = re(`${START}(?:maybe|might|perhaps|if\\s+possible|optional|not\\s+sure)${END}`);
const FILL = '(?:the|a|an|our|that|this|whole|entire|online|separate|part|idea|feature|section|page|option|for|now|right|any|all|both)';
const FILLERS_RE = re(`^\\s+(?:${FILL}\\s+)*$`);
const LIST_FILLERS_RE = re(`^(?:and\\s+)?(?:${FILL}\\s+)*$`);
const JOIN_RE = re(`^\\s*(?:and|or|&|\\/)\\s+(?:${FILL}\\s+)*$`);
const SUFFIX_RE = re(`^\\s+(?:page|section|feature|part|option)s?${END}`);
const OUT_RE = re(`^\\s+(?:out|off)${END}(?!\\s+of)`);
const NOW = '\\s+(?:for\\s+now|right\\s+now|now|for\\s+the\\s+moment|at\\s+the\\s+moment|in\\s+(?:the\\s+)?first\\s+version)';
const NOW_RE = re(`^${NOW}${END}`);
const LIST_END_RE = re(`^(?:${NOW})?(?:\\s+(?:please|also|too))?$`);
const LATER = '(?:(?:for\\s+)?later(?:\\s+on)?|afterwards|after\\s+(?:the\\s+)?launch|in\\s+(?:the\\s+)?(?:phase\\s+(?:2|two)|(?:second|next)\\s+phase)|next\\s+phase)';
const PRONOUN = '(?:it|that|this|them|they|those|these)';
const WHO = "(?:(?:we|i|you|let['’]?s|can|will|could|shall|may|['’]ll)\\s*)*";
const ADD = '(?:add|do|include|build|put|make|think\\s+about|look\\s+at|see\\s+about|consider)';
/** "for now, we will add it later" after something dropped, also as the next sentence. */
const LATER_TAIL_RE = re(
  `^(?:\\s+${LATER}|[\\s,]*(?:maybe|perhaps)\\s+${LATER}|[\\s,.;:!-]*(?:(?:and|but|so|then|maybe)\\s+)?(?:${WHO}${ADD}\\s+${PRONOUN}(?:\\s+(?:in|on|back))?\\s+${LATER}|${PRONOUN}\\s+(?:can|will|could)\\s+(?:wait|(?:come|be\\s+(?:added|done))\\s+${LATER})))${END}`,
);
/** After the thing: "gallery not now", "gallery for now no", "gallery can wait", "gallery will come later". */
const AFTER_RE = re(
  `^\\s*[,:-]?\\s*(?:(?:is|are)\\s+)?(?:not\\s+(?:right\\s+)?now|not\\s+for\\s+now|for\\s+now\\s+no|no\\s+for\\s+now|(?:can|could|will)\\s+(?:wait|(?:come|be\\s+(?:added|done))\\s+${LATER}))${END}`,
);
/** "we will add the X" (with "later" right after it). */
const ADD_THING_RE = re(`${START}(?:(?:we|i|you)(?:\\s+(?:will|can|could|shall)|['’]ll)|let['’]?s|let\\s+us)\\s+(?:add|do|include|build|put)\\s+(?:${FILL}\\s+)*$`);
const LATER_NEXT_RE = re(`^\\s+${LATER}${END}`);
/** "we will add photos of our studio later" is about content, not about dropping a gallery. */
const CONTENT_THING_RE = /^(?:photos?|pictures?|images?)\s/i;

/** Where "(for now), we will add it later" after `end` stops, or null. */
export function laterTail(text: string, end: number): number | null {
  const now = NOW_RE.exec(text.slice(end));
  const from = end + (now ? now[0].length : 0);
  const m = LATER_TAIL_RE.exec(text.slice(from));
  return m ? from + m[0].length : null;
}

/**
 * Everything dropped in one sentence. `kept`: things with "don't skip" in front of them, so the negative
 * word is not read as "not wanted".
 */
export function findDrops(text: string, sentence: Piece, thingsIn: (p: Piece) => Thing[]): { drops: Drop[]; kept: Thing[] } {
  const drops: Drop[] = [];
  const kept: Thing[] = [];
  const clauses = splitClauses(text, sentence);
  const inOrder = (p: Piece) => thingsIn(p).sort((a, b) => a.start - b.start);

  /** The thing at `from` (after filler words), with the things joined to it by "and". */
  const chain = (things: Thing[], from: number, first: RegExp): Thing[] => {
    const out: Thing[] = [];
    let at = from;
    for (const t of things) {
      if (t.start < at) continue;
      if (!(out.length ? JOIN_RE : first).test(text.slice(at, t.start))) break;
      at = t.end + (SUFFIX_RE.exec(text.slice(t.end))?.[0].length ?? 0);
      out.push({ ...t, end: at });
    }
    return out;
  };
  const add = (start: number, end: number, things: Thing[], forNow: boolean) => {
    const now = NOW_RE.exec(text.slice(end));
    const later = laterTail(text, end);
    drops.push({ start, end: later ?? end + (now ? now[0].length : 0), things, when: later !== null ? 'later' : now || forNow ? 'now' : 'never' });
  };

  clauses.forEach((clause, ci) => {
    if (HEDGE_RE.test(clause.text)) return;
    const things = inOrder(clause);
    if (!things.length) return;

    for (const m of clause.text.matchAll(VERB_RE)) {
      const start = clause.start + m.index;
      const before = text.slice(clause.start, start);
      const last = /(?:do\s+not|\S+)\s*$/i.exec(before);
      const negated = !!last && last[0].trim().split(/\s+/).some(isNegationWord);
      const lead = negated ? before.slice(0, last.index) : before;
      if (ACTOR_RE.test(before) || EDIT_PAIR_RE.test(before) || !(LEAD_RE.test(lead) || LEAD_AND_RE.test(lead))) continue;
      const verbEnd = start + m[0].length;
      // "drop us a message", "drop a WhatsApp"
      if (/^drop$/i.test(m[0]) && /^\s+(?:an?|us|me|in|by|off)\s/i.test(text.slice(verbEnd))) continue;
      const found = chain(things, verbEnd, FILLERS_RE);
      if (!found.length) continue;
      let end = found[found.length - 1].end;
      const out = OUT_RE.exec(text.slice(end));
      const putOff = /^leave$/i.test(m[0]) && (NOW_RE.test(text.slice(end)) || laterTail(text, end) !== null);
      if (NEEDS_OUT.test(m[0]) && !out && !putOff) continue;
      if (out) end += out[0].length;
      if (negated) {
        kept.push(...found);
        continue;
      }
      // "skip the gallery, blog and map": the next clauses only list more things
      for (let i = ci + 1; i < clauses.length && clauses[i - 1].end === end && /^\s*,\s*$/.test(text.slice(end, clauses[i].start)); i++) {
        const more = chain(inOrder(clauses[i]), clauses[i].start, LIST_FILLERS_RE);
        if (!more.length || !LIST_END_RE.test(text.slice(more[more.length - 1].end, clauses[i].end))) break;
        found.push(...more);
        end = more[more.length - 1].end;
      }
      add(start, end, found, /\bfor\s+now\b/i.test(before + text.slice(verbEnd, found[0].start)));
    }

    for (const t of things) {
      if ([...drops, ...kept].some((d) => t.start < d.end && d.start < t.end)) continue;
      const end = t.end + (SUFFIX_RE.exec(text.slice(t.end))?.[0].length ?? 0);
      const after = AFTER_RE.exec(text.slice(end));
      if (after) {
        add(t.start, end + after[0].length, [{ ...t, end }], true);
        if (/later|launch|phase|wait/i.test(after[0])) drops[drops.length - 1].when = 'later';
        continue;
      }
      const lead = ADD_THING_RE.exec(text.slice(clause.start, t.start));
      const later = LATER_NEXT_RE.exec(text.slice(end));
      if (lead && later && !CONTENT_THING_RE.test(text.slice(t.start, t.end)))
        drops.push({ start: clause.start + lead.index, end: end + later[0].length, things: [{ ...t, end }], when: 'later' });
    }
  });
  return { drops, kept };
}

/** "Gallery: later phase", "No blog for now", "No gallery, blog and map". */
export function dropStatement(d: Pick<Drop, 'things' | 'when'>): string {
  const names = [...new Set(d.things.map((t) => t.name))].map((n, i) =>
    (i === 0 && d.when === 'later') || /^[A-Z][a-z]*[A-Z]/.test(n) ? n : n.charAt(0).toLowerCase() + n.slice(1),
  );
  const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0];
  return d.when === 'later' ? `${list}: later phase` : `No ${list}${d.when === 'now' ? ' for now' : ''}`;
}

/** A list without the dropped names: "home, classes, gallery, contact" -> "home, classes, contact". */
export function withoutNames(list: string, names: string[]): string {
  let out = list;
  for (const n of names) {
    const name = `${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:\\s+page)?`;
    out = out
      .replace(re(`(?:\\s*,\\s*(?:and\\s+)?|\\s+and\\s+(?:an?\\s+)?|\\s*&\\s*)${name}${END}`, 'giu'), '')
      .replace(re(`${START}${name}\\s*(?:,\\s*(?:and\\s+)?|\\s+and\\s+|&\\s*)`, 'giu'), '');
  }
  return out;
}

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

const VERB_RE = re(`${START}(?:skip|leave\\s+out|leave|take\\s+out|take|keep|drop|remove|exclude|get\\s+rid\\s+of|cut(?:\\s+out)?|scrap|cancel|ditch|forget(?:\\s+about)?|no\\s+need\\s+(?:for|of|to\\s+(?:have|add|include)))${END}`, 'giu');
/** Also drops a thing the rules have no name for: "don't need the events calendar". */
const DONT_NEED_RE = re(`${START}(?:(?:do\\s+not|don['’]?t)\\s+(?:need|want|add|include|bother\\s+with)|no\\s+longer\\s+(?:need|want))${END}`, 'giu');
/** These verbs drop something only with a word after it: "leave the blog out", "leave the blog for now". */
const NEEDS_OUT = /^(?:leave|take|keep)$/i;
/** Words that may stand between the start of the clause and the verb ("Actually, I think we can skip ..."). */
const LEAD_RE = re(
  `^(?:(?:actually|ok|okay|hmm+|oh|wait|no|yes|yeah|on\\s+second\\s+thoughts?|instead|and|also|but|so|then|please|pls|kindly|let['’]?s|let\\s+us|we|i|you|can|could|should|will|would|like|want|need|to|for|now|think|just|better|sorry|hi|maam|sir)${END}[\\s,]*|['’](?:ll|d)\\s+)*$`,
);
const LEAD_AND_RE = /(?:^|\s)(?:and|but|so|then|please)\s+(?:please\s+|also\s+|just\s+)?$/i;
/** Somebody using the site: "customers can remove orders" is a feature, not something dropped. */
const ACTOR_RE = re(`${START}(?:customers?|users?|people|visitors?|members?|clients?|guests?|patients?|students?|parents?|they|staff|admins?|able\\s+to|option\\s+to|button\\s+to|allow|let\\s+them)${END}`);
/** "add and remove bookings" is what an admin does. */
const EDIT_PAIR_RE = /(?:^|\s)(?:add|edit|update|create|change|view|manage|book|reserve|order|schedule|reschedule)\s*(?:,|\/|and|or)\s*$/i;
const HEDGE_RE = re(`${START}(?:maybe|might|perhaps|if\\s+possible|optional|not\\s+sure)${END}`);
const FILL = '(?:the|a|an|our|my|your|that|this|those|these|whole|entire|online|separate|part|idea|feature|section|page|option|for|now|right|any|all|both)';
const FILLERS_RE = re(`^\\s+(?:${FILL}\\s+)*$`);
const LIST_FILLERS_RE = re(`^(?:and\\s+)?(?:${FILL}\\s+)*$`);
const JOIN_RE = re(`^\\s*(?:and|or|&|\\/)\\s+(?:${FILL}\\s+)*$`);
const SUFFIX_RE = re(`^\\s+(?:page|section|feature|part|option|thing|stuff|bit|idea|wala|one)s?${END}`);
const ENDS_RE = /^\s*(?:$|[.,;!?)\n])/;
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

/** "drop" as part of the name of something: "pickup and drop", "pick-up & drop", "drop-off", "dropdown", "drag and drop". */
const DROP_NOUN_RE = re(
  `${START}(?:(?:pick(?:[\\s-]?ups?)?|drag)\\s*(?:and|&|n|or|\\/|\\+|-|,)?\\s*drop(?:s|ping)?(?:[\\s-]?offs?)?|drop[\\s-]?(?:offs?|downs?|box|boxes|points?|locations?|zones?|ship(?:ping|ped)?))${END}`,
  'giu',
);
/** The text with those names blanked out (same length), so only "drop" as a verb is left to find. */
const onlyVerbs = (text: string) => text.replace(DROP_NOUN_RE, (m) => '_'.repeat(m.length));

/** A word that takes something out, for checking an Excluded point of the AI: "ditch the 3d viewer". `at`: where the quote is in `text`. */
export const hasDropWord = (text: string, at = { start: 0, end: text.length }) => new RegExp(VERB_RE.source, 'iu').test(onlyVerbs(text).slice(at.start, at.end));

/** Words that say nothing about which part of the site is meant. */
const NO_NAME = new Set(
  ('the a an our my your that this those these whole entire separate any all both some other extra additional part idea feature features section page pages option options ' +
    'service services facility facilities function functionality system thing things stuff bit item items kind type one ones wala now for').split(' '),
);
/** True for a name that names nothing: "option", "the feature". An exclusion always needs a real name. */
const nameless = (name: string) => (name.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).every((w) => NO_NAME.has(w));
/** The same for a whole exclusion: "drop option", "No option", "don't need the feature". */
export const namesNothing = (text: string) =>
  nameless(
    text
      .replace(new RegExp(VERB_RE.source, 'giu'), ' ')
      .split(/\s+/)
      .filter((w) => !isNegationWord(w))
      .join(' ')
      .replace(/(?<![\p{L}])(?:needed|needs?|required|requires?|wanted|wants?|necessary|excluded|removed|dropped|client|user|is|are|be|do|does|to|will|should|please|included?)(?![\p{L}])/giu, ' '),
  );

/** Words that are not a part of a website: "skip it", "drop the price", "no need to hurry". */
const NOT_A_THING_RE =
  /(?<![\p{L}])(?:it|that|this|them|those|these|everything|anything|nothing|something|all|rest|me|us|you|we|i|he|she|they|to|too|is|are|was|be|about|from|in|into|price|prices|cost|budget|rate|date|deadline|time|day|call|line|message|mail|email|hurry|rush|worry|tension|problem|issue|old|idea|kuch|kuchh|aur|bas|ab|abhi|more|much|any|very|fancy|photos?|text|content|logo|domain|hosting|revisions?|changes?|approval|support|maintenance|but|and|or|what|who|how|website|site|app|project)(?![\p{L}])/iu;
const OTHER_NOT_NEEDED_RE =
  /^(?:(?:and|also|but|so|actually)\s+)*(?:the\s+)?([\p{L}][\p{L}'’-]*(?:\s+(?!(?:also|is|are|was|not|really|ko)\s)[\p{L}][\p{L}'’-]*){0,2})\s+(?:(?:also|really|is|are|thing|part)\s+)*(?:not\s+(?:needed|required|necessary)|(?:ko\s+)?hata\s*(?:do|dena)|rehne\s+do|nahi\s+chahiye|beda)(?![\p{L}])/iu;
const OTHER_RE = re(
  `^\\s+(?:${FILL}\\s+)*(\\d?[\\p{L}][\\p{L}'’-]*(?:\\s+(?!(?:for|now|please|actually|also|too|thing|part|stuff|bit|section|feature|idea|option|as|because|since|instead|from|at|on|in)${END})[\\p{L}][\\p{L}'’-]*){0,2})(?=(?:\\s+(?:thing|part|stuff|bit|section|feature|idea|option)s?)?\\s*(?:$|[.,;!?)\\n]|(?:for|now|please|actually|altogether|completely|also|too|as|because|since|coz|instead|from|and|but|we|later)${END}))`,
);
const named = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** A thing with no name in the feature list, right after a drop word: "no need for the loyalty card". */
function otherThing(text: string, from: number, to: number): Thing | null {
  const m = OTHER_RE.exec(text.slice(from, to));
  if (!m || NOT_A_THING_RE.test(m[1]) || nameless(m[1])) return null;
  const start = from + m[0].length - m[1].length;
  const end = start + m[1].length;
  return { start, end: end + (SUFFIX_RE.exec(text.slice(end))?.[0].length ?? 0), name: named(m[1]), page: /^\s+pages?(?![\p{L}])/iu.test(text.slice(end)) };
}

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

    // a thing the rules have no name for: "don't need the events calendar", "loyalty card not needed"
    for (const m of clause.text.matchAll(DONT_NEED_RE)) {
      const start = clause.start + m.index;
      const other = otherThing(text, start + m[0].length, clause.end);
      if (!other || things.some((t) => t.start < other.end && other.start < t.end) || ACTOR_RE.test(text.slice(clause.start, start))) continue;
      add(start, other.end, [other], false);
    }
    const not = OTHER_NOT_NEEDED_RE.exec(clause.text);
    if (not && !NOT_A_THING_RE.test(not[1]) && !nameless(not[1])) {
      const start = clause.start + not[0].indexOf(not[1]);
      const thing = { start, end: start + not[1].length, name: named(not[1]) };
      if (!things.some((t) => t.start < thing.end && thing.start < t.end)) add(start, clause.start + not[0].length, [thing], false);
    }

    for (const m of onlyVerbs(clause.text).matchAll(VERB_RE)) {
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
      if (!found.length && !NEEDS_OUT.test(m[0])) {
        const other = otherThing(text, verbEnd, clause.end);
        if (other) found.push(other);
      } else if (!found.length && /^leave$/i.test(m[0])) {
        // "leave the wishlist": only when the rules know nothing better and nothing follows ("leave it to me")
        const other = otherThing(text, verbEnd, clause.end);
        if (other && ENDS_RE.test(text.slice(other.end))) found.push(other);
      }
      if (!found.length) continue;
      let end = found[found.length - 1].end;
      const out = OUT_RE.exec(text.slice(end));
      const putOff = /^leave$/i.test(m[0]) && (NOW_RE.test(text.slice(end)) || laterTail(text, end) !== null);
      if (NEEDS_OUT.test(m[0]) && !out && !putOff && !(/^leave$/i.test(m[0]) && ENDS_RE.test(text.slice(end)))) continue;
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

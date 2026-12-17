/**
 * A project: the original request plus up to 5 client replies. Combines what every message says
 * into one review, without ever settling a conflict silently. Pure functions.
 *
 * - A reply's Confirmed point settles earlier Unclear points about the same decision (for features:
 *   the same feature, or the question it answers by number).
 * - A reply that gives a different value for something already Confirmed (budget, deadline, page
 *   count, revisions), or asks for a feature that was not wanted, makes the decision *Changed*:
 *   both quotes are shown and the decision stays open until the user picks one.
 * - A reply that drops a feature confirmed before is *Changed* too, but the feature is out straight away
 *   (the client said so); the user can bring it back.
 */

import { buildQuestions, computeDecisions } from './analyze';
import { cutFeature, dropsPage, nameWords, sameFeature } from './sameThing';
import { withoutNames } from './drops';
import { excludedPageNames, featureKeys, goLiveText, isEventDate, pageNames, parseAmounts, runRules, settlesPages } from './ruleEngine';
import { hasNativeScript, readable } from './negation';
import { normalize } from './normalize';
import type { SentQuestion } from './reply';
import type { Analysis, Notice, Point } from './types';

export interface Message {
  /** 0 for the original request, 1-5 for client replies. */
  index: number;
  /** What the user pasted. */
  input: string;
  /** The client's words that were analysed (only the client's lines for a chat). */
  text: string;
  clientName: string | null;
  /** Points for this message alone; ids are unique within the message. */
  points: Point[];
  ignored: string[];
  mode: 'rules' | 'ai';
  notices: Notice[];
  /** Replies only: the questions this reply answers, as they were sent. */
  sent?: SentQuestion[];
  /** Replies only: the reply was numbered (answers matched to the sent questions). */
  numbered?: boolean;
}

export const messageLabel = (index: number) => (index === 0 ? 'Request' : `Reply ${index}`);

export type Choice = 'old' | 'new';

/** A reply contradicts an earlier confirmed value (or wanted / not wanted for a feature). */
export interface Conflict {
  /** Stable id for the user's choice: "c-" + the new point's id. */
  id: string;
  decision: number;
  old: Point;
  new: Point;
  choice?: Choice;
  /** A dropped feature: already Excluded, so nothing waits for the user. */
  applied?: boolean;
}

/** What one reply changed. */
export interface ReplyChange {
  msg: number;
  /** New Confirmed points from this reply. */
  confirmed: Point[];
  /** New Excluded points from this reply. */
  excluded: Point[];
  /** New Unclear points from this reply. */
  unclear: Point[];
  /** Earlier Unclear points this reply settled. */
  resolved: { point: Point; by: Point }[];
  conflicts: Conflict[];
}

export interface ProjectView {
  /** The combined review: active points from every message, decisions, readiness, questions. */
  analysis: Analysis;
  /** Conflicts the user has not decided yet. */
  openConflicts: Conflict[];
  /** One entry per reply, in order. */
  changes: ReplyChange[];
}

/** A comparable value for decisions that hold one value: budget, page count, deadline, revisions. */
export function valueKey(p: Point): string | null {
  if (p.label !== 'Confirmed') return null;
  const q = p.quote;
  switch (p.decision) {
    case 5: {
      const a = parseAmounts(q);
      return a ? a.join('-') : null;
    }
    case 2: {
      const m = /(\d+|one|two|three|four|five|six|seven|eight|nine|ten|single)[\s-]*pages?\b/i.exec(q) ?? /^(\d{1,2})$/.exec(q.trim());
      return m ? String(WORDS[m[1].toLowerCase()] ?? Number(m[1])) : null;
    }
    case 9: {
      const m = /(\d+|one|two|three|four|five|six|seven|eight|nine|ten|unlimited)\b/i.exec(q);
      return m ? String(WORDS[m[1].toLowerCase()] ?? m[1].toLowerCase()) : null;
    }
    case 4: {
      // an event date ("Event on 25 Dec") is not a deadline
      if (!/^deadline:/i.test(p.statement) && (p.source === 'rule' || isEventDate(q))) return null;
      const when = goLiveText(q) ?? q;
      const d = DATE_KEY_RE.exec(when);
      if (d) {
        const day = Number(d[1] ?? d[4]);
        const mon = (d[2] ?? d[3]).slice(0, 3).toLowerCase();
        return `${day}-${mon}`;
      }
      // "by 15th": the month is not stated
      const only = /(?<![\p{L}\p{N}])(\d{1,2})(?:st|nd|rd|th)?[\s.!]*$/iu.exec(when);
      if (only) return `${Number(only[1])}-?`;
      return normalize(when)
        .replace(/^(?:(?:go[\s-]live|be live|live|launch(?:ed)?|ready|done|deadline(?: is)?|need it|want it|needed|due)\s+)?(?:(?:by|before|on|until|till|in|within)\s+)?/, '')
        .replace(/[.!,;]+$/, '');
    }
    default:
      return null;
  }
}

const WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, single: 1 };
const MONTHS = 'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?';
const DATE_KEY_RE = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${MONTHS})\\b|\\b(${MONTHS})\\.?\\s+(\\d{1,2})\\b`, 'i');

/** Names a conflict by what it is about, so the user's pick stays when the AI's points replace the rules' points. */
function conflictId(p: Point): string {
  return `c-m${p.msg ?? 0}-${p.decision}-${valueKey(p) ?? (featureKeys(readable(p)).sort().join('+') || normalize(p.quote))}`;
}

/** True when point `b` (from a later message) contradicts point `a`. */
export function contradicts(a: Point, b: Point): boolean {
  if (typeof a.decision !== 'number' || a.decision !== b.decision) return false;
  if (a.label === 'Confirmed' && b.label === 'Confirmed') {
    const ka = valueKey(a);
    const kb = valueKey(b);
    return ka !== null && kb !== null && ka !== kb && !narrows(b, a) && !narrows(a, b);
  }
  // a feature wanted in one message and not wanted in another
  const flip = (a.label === 'Confirmed' && b.label === 'Excluded') || (a.label === 'Excluded' && b.label === 'Confirmed');
  if (flip && a.decision === 3) {
    return a.label === 'Excluded' ? sameFeature(a, b) : sameFeature(b, a);
  }
  return false;
}

/** True when `b` says the same as `a`, only more exactly: "15 January" for "by 15th", "70k" for "60k to 80k". */
export function narrows(b: Point, a: Point): boolean {
  if (a.decision !== b.decision) return false;
  const ka = valueKey(a);
  const kb = valueKey(b);
  if (!ka || !kb || ka === kb) return false;
  if (a.decision === 4) return ka.endsWith('-?') && kb.startsWith(ka.slice(0, -1));
  if (a.decision !== 5) return false;
  const [low, high] = ka.split('-').map(Number);
  return high > low && kb.split('-').map(Number).every((n) => n >= low && n <= high);
}

/** True when a later Confirmed / Excluded point `p` settles the earlier Unclear point `e`. */
export function settles(p: Point, e: Point, sent: SentQuestion[]): boolean {
  if (e.label !== 'Unclear' || p.label === 'Unclear') return false;
  // a numbered answer settles the point its question was about, when it answers that decision
  if (p.answer) {
    const q = sent[p.answer - 1];
    if (q?.pointId === e.id && q.decision === p.decision) return true;
  }
  // "exactly 60 products" settles "around 60 products"
  if (p.decision === 'other' && e.decision === 'other') {
    const thing = /\d+\s+([\p{L}]+)/u;
    const a = thing.exec(p.quote)?.[1].toLowerCase();
    return !!a && a === thing.exec(e.quote)?.[1].toLowerCase();
  }
  // "cut the tournament stuff" settles "perhaps a tournament page", filed under Pages
  if (p.label === 'Excluded' && p.decision === 3 && e.decision === 2) return sameFeature(p, e);
  if (typeof p.decision !== 'number' || p.decision !== e.decision) return false;
  // features are many: only the same feature is settled
  if (p.decision === 3) {
    if (p.label === 'Excluded') return sameFeature(p, e);
    const ke = featureKeys(e.quote);
    return featureKeys(p.quote).some((k) => ke.includes(k)) || sameFeature({ ...p, source: 'ai' }, e);
  }
  return true;
}

/**
 * A bare word in a reply for something already confirmed: "site" when the website is confirmed, "booking" when
 * customers can "book a table". It adds nothing, so it is not shown a second time.
 */
function repeats(p: Point, earlier: Point[]): boolean {
  if (p.label !== 'Confirmed' || p.answer || p.business) return false;
  const same = earlier.filter((e) => e.label === 'Confirmed' && e.decision === p.decision && !e.business);
  if (p.decision === 1) return same.length > 0 && /^(?:new\s+)?(?:web\s*site|site|web\s+app|app|page)$/i.test(p.quote.trim());
  // "6 weeks is fine" after "in 6 weeks"
  if (p.decision === 4 || p.decision === 5 || p.decision === 9) {
    const key = valueKey(p);
    return key !== null && same.some((e) => valueKey(e) === key);
  }
  if (p.decision !== 3 || nameWords(p.quote).length > (p.source === 'ai' ? 2 : 1)) return false;
  const keys = featureKeys(p.quote);
  return keys.length > 0 && same.some((e) => keys.every((k) => featureKeys(e.quote).includes(k)));
}

/** True when the page list `p` has every page of the earlier point `e` ("menu" in "home, menu, contact"). */
function coversPages(p: Point, e: Point): boolean {
  if (p.decision !== 2 || e.decision !== 2) return false;
  const names = pageNames(p.quote).map((n) => n.toLowerCase());
  const old = pageNames(e.quote).map((n) => n.toLowerCase());
  return old.length > 0 && names.length > 1 && old.every((n) => names.includes(n));
}

/** True when the Excluded point `e` takes out something the Confirmed point `p` names. */
function takesOut(e: Point, p: Point): boolean {
  if (p.label !== 'Confirmed') return false;
  if (p.decision === 3) return contradicts(p, { ...e, decision: 3 });
  return p.decision === 2 && (withoutExcluded(p, e)[0]?.statement !== p.statement || pageNames(p.quote).some((n) => dropsPage(e, n)));
}

/**
 * A Confirmed point without what the Excluded point `e` takes out: nothing is left of "gallery of our
 * studio"; a point that named several features keeps the others; a page list or an AI project line loses it.
 */
function withoutExcluded(p: Point, e: Point): Point[] {
  if (p.label !== 'Confirmed' || p.finish) return [p];
  const keys = featureKeys(readable(e));
  const named = (t: string) => featureKeys(t).some((k) => keys.includes(k)) || sameFeature(e, { ...p, quote: t });
  const pages = excludedPageNames(e.quote);
  if (p.decision === 2) {
    if (settlesPages(p.quote)) return [{ ...p, statement: withoutNames(p.statement, pages) }];
    return excludedPageNames(p.quote).some((n) => pages.includes(n)) || (e.drop && named(p.quote)) ? [] : [p];
  }
  if (p.decision === 3 && named(readable(p))) {
    const rest = runRules(p.quote).points.filter((r) => r.label === 'Confirmed' && r.decision === 3 && !named(r.quote));
    if (p.source === 'ai') {
      // the AI often puts several features in one point: the others stay, in its own words
      const left = cutFeature(p.statement, e);
      if (left && left !== p.statement) return [{ ...p, statement: left }];
      // its own words no longer name the dropped one, and the quote has more in it than that
      if (left && (hasNativeScript(p.quote) || nameWords(p.quote).some((w) => !named(w) && !nameWords(e.quote).includes(w)))) return [p];
    }
    return rest.map((r, i) => ({ ...p, id: `${p.id}-${i + 1}`, quote: r.quote, statement: r.statement }));
  }
  // an AI project line that also lists the dropped feature: the rules' own project line instead
  if (e.drop && p.decision === 1 && named(p.statement)) {
    const facts = runRules(p.quote).points.filter((r) => r.label === 'Confirmed' && r.decision === 1 && !named(r.statement));
    const own = facts.find((r) => !r.business);
    const business = facts.find((r) => r.business);
    if (own && business) return [{ ...p, statement: `${own.statement} for ${business.statement.replace(/^Business:\s*/, '')}` }];
    return [own ? { ...p, statement: own.statement, quote: own.quote } : { ...p, statement: withoutNames(p.statement, keys) }];
  }
  if (e.drop && p.decision === 'other' && named(p.quote) && featureKeys(p.quote).every((k) => keys.includes(k))) return [];
  return [p];
}

/**
 * A page that was listed and then dropped ("4 pages - home, classes, gallery, contact" ... "skip the
 * gallery") leaves a count and a list that no longer agree. Pages become Unclear, with the pages that are
 * left as a question the client can answer with yes.
 */
function askPagesLeft(points: Point[]): Point[] {
  const excluded = points.filter((p) => p.label === 'Excluded');
  const listed = points.filter((p) => p.label === 'Confirmed' && p.decision === 2 && pageNames(p.quote).length > 1);
  // the newest list is the one that counts
  const list = listed[listed.length - 1];
  if (!list || !excluded.length) return points;
  const names = pageNames(list.quote);
  const out = names.filter((n) => excluded.some((e) => dropsPage(e, n)));
  const left = names.filter((n) => !out.includes(n)).map((n) => n.toLowerCase());
  if (!out.length || !left.length) return points;
  const count = `${left.length} page${left.length === 1 ? '' : 's'}`;
  const ask: Point = {
    ...list,
    label: 'Unclear',
    statement: `Pages without ${out.map((n) => n.toLowerCase()).join(' and ')}: ${left.join(', ')}`,
    reason: `${out.join(' and ')} was in the page list, but the client took it out. Check the new list and count.`,
    question: `So ${count}: ${left.join(', ')}?`,
  };
  return points.flatMap((p) => (p === list ? [ask] : p.decision === 2 && (p.label === 'Confirmed' || (p.label === 'Unclear' && p.source === 'ai')) ? [] : [p]));
}

const tag = (m: Message): Point[] => m.points.map((p) => ({ ...p, id: `m${m.index}-${p.id}`, msg: m.index }));

/** Combine the request and its replies into one review. `choices` are the user's picks for conflicts. */
export function combine(messages: Message[], choices: Record<string, Choice> = {}): ProjectView {
  if (!messages.length) throw new Error('A project needs the original request');
  let active: Point[] = askPagesLeft(tag(messages[0]));
  let open: Conflict[] = [];
  const changes: ReplyChange[] = [];

  for (const m of messages.slice(1)) {
    const sent = m.sent ?? [];
    const change: ReplyChange = { msg: m.index, confirmed: [], excluded: [], unclear: [], resolved: [], conflicts: [] };
    const earlier = active;
    const removed = new Set<Point>();
    const added: Point[] = [];
    /** Earlier points left over after something in them was dropped: a second drop can take out more. */
    const cut = new Set<Point>();
    for (const p of tag(m)) {
      if (p.label === 'Unclear') {
        added.push(p);
        change.unclear.push(p);
        continue;
      }
      // an open conflict about the same thing: the newest value is compared with the latest one
      // (a dropped feature is only about that feature, not about the others its old quote also named)
      const openRival = open.find((c) => contradicts(c.new, p) || (c.applied ? p.label === 'Excluded' && p.decision === 3 && sameFeature(p, c.new) : contradicts(c.old, p)));
      // it repeats the newer value of an open conflict: the conflict stays for the user to decide
      if (openRival && !contradicts(openRival.new, p)) continue;
      // the client drops something confirmed before: Changed, and out straight away unless the user keeps it
      const out = p.label === 'Excluded' && !openRival ? [...earlier, ...cut].filter((e) => !removed.has(e) && takesOut(p, e)) : [];
      if (out.length) {
        const id = conflictId(p);
        const choice = choices[id] ?? choices[`c-${p.id}`];
        const old = out.find((e) => e.decision === 3) ?? out[0];
        const c: Conflict = { id, decision: p.decision as number, old, new: p, choice, applied: true };
        change.conflicts.push(c);
        if (choice === 'old') continue;
        if (!choice) open.push(c);
        for (const e of out) {
          removed.add(e);
          if (cut.has(e)) added.splice(added.indexOf(e), 1);
          const rest = withoutExcluded(e, p);
          for (const r of rest) cut.add(r);
          added.push(...rest);
        }
      }
      const rival = openRival ? openRival.new : out.length ? undefined : earlier.find((e) => !removed.has(e) && contradicts(e, p));
      if (rival) {
        if (openRival) open = open.filter((c) => c !== openRival);
        const id = conflictId(p);
        const choice = choices[id] ?? choices[`c-${p.id}`];
        const c: Conflict = { id, decision: p.decision as number, old: rival, new: p, choice };
        change.conflicts.push(c);
        if (!choice) {
          removed.add(rival);
          open.push(c);
        } else if (choice === 'new') {
          removed.add(rival);
          added.push(p);
          (p.label === 'Confirmed' ? change.confirmed : change.excluded).push(p);
        }
        continue;
      }
      if (!repeats(p, earlier.filter((e) => !removed.has(e)))) {
        added.push(p);
        (p.label === 'Confirmed' ? change.confirmed : change.excluded).push(p);
      }
      for (const e of earlier) {
        // "15 January" replaces "by 15th"; a full page list replaces one that is part of it
        if (!removed.has(e) && e.label === 'Confirmed' && p.label === 'Confirmed' && (narrows(p, e) || coversPages(p, e))) removed.add(e);
        if (removed.has(e) || !settles(p, e, sent)) continue;
        removed.add(e);
        change.resolved.push({ point: e, by: p });
      }
    }
    active = askPagesLeft([...earlier.filter((e) => !removed.has(e)), ...added]);
    changes.push(change);
  }

  // what is excluded is also out of page lists and project lines, in every message
  for (const e of active.filter((p) => p.label === 'Excluded')) active = active.flatMap((p) => withoutExcluded(p, e));

  const allText = messages.map((m) => m.text).join('\n');
  const changed = new Set(open.filter((c) => !c.applied).map((c) => c.decision));
  const decisions = computeDecisions(active, allText).map((d) => (changed.has(d.item.id) ? { ...d, status: 'changed' as const } : d));
  const ready = decisions.filter((d) => d.item.blocker).every((d) => d.status === 'settled');
  const analysis: Analysis = {
    clientText: messages[0].text,
    points: active,
    decisions,
    missing: decisions.filter((d) => d.status === 'missing').map((d) => d.item),
    settledCount: decisions.filter((d) => d.status === 'settled').length,
    ready,
    questions: buildQuestions(active, decisions, ready ? 3 : 5, allText),
    ignored: messages.flatMap((m) => m.ignored),
    mode: messages[0].mode,
  };
  return { analysis, openConflicts: open, changes };
}

/** A message from an analysis of its text. */
export function toMessage(
  index: number,
  input: string,
  analysis: Analysis,
  extra: { clientName?: string | null; notices?: Notice[]; sent?: SentQuestion[]; numbered?: boolean } = {},
): Message {
  return {
    index,
    input,
    text: analysis.clientText,
    clientName: extra.clientName ?? null,
    points: analysis.points,
    ignored: analysis.ignored,
    mode: analysis.mode,
    notices: extra.notices ?? [],
    ...(extra.sent ? { sent: extra.sent } : {}),
    ...(extra.numbered !== undefined ? { numbered: extra.numbered } : {}),
  };
}

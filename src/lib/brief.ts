/**
 * Draft brief: built only from Confirmed points (and the client's own "not wanted" list).
 * Every checklist item without a Confirmed point shows "To be confirmed".
 * Pure functions; the Brief screen edits the returned object and formats it for copying.
 */

import { CHECKLIST, isCovered } from './checklist';
import { isGoLive } from './ruleEngine';
import type { FinishLine } from './finishLines';
import type { SentQuestion } from './reply';
import type { Analysis, DecisionRef, Point } from './types';

export const TBC = 'To be confirmed';
export const CLOSING_LINE = 'Please reply OK once these are confirmed, so we both agree on the scope.';

export interface BriefField {
  key: string;
  decision: DecisionRef;
  label: string;
  /** Empty string means "To be confirmed". */
  value: string;
  /** Ids of the Confirmed points the value came from (for quote highlighting). */
  pointIds: string[];
  /** The user edited this field and a client reply points to a different value: shown, never applied by itself. */
  suggestion?: string;
}

export interface BriefItem {
  id: string;
  text: string;
  /** Deliverables only: whether it is included when copying. */
  included: boolean;
  pointIds: string[];
  /** Questions only: the checklist decision asked about, and the Unclear point it came from. */
  decision?: DecisionRef;
  pointId?: string;
}

export interface Brief {
  title: string;
  /** The user edited the title and a client reply points to a different one. */
  titleSuggestion?: string;
  fields: BriefField[];
  deliverables: BriefItem[];
  notIncluded: BriefItem[];
  questions: BriefItem[];
}

const PREFIX_RE = /^(?:budget|deadline|pages|design reference|design|domain|languages):\s*/i;
// AI statements are sentences that often repeat the field name: "Deadline is in 2 weeks."
const SUBJECT_RE = /^(?:the\s+)?(?:project\s+|launch\s+|go-live\s+)?(?:budget|deadline|launch date|go-live date)\s+(?:is|will be)\s+/i;

/**
 * The point's statement as a brief value: without the "Budget: " style prefix used on the Review
 * screen, without a repeated field name ("Deadline is ..."), and without a final full stop.
 */
export function fieldText(p: Pick<Point, 'statement'>): string {
  const base = p.statement.trim().replace(PREFIX_RE, '').replace(/\.$/, '').trim();
  const t = base.replace(SUBJECT_RE, '');
  return t === base ? t : t.charAt(0).toUpperCase() + t.slice(1);
}

function uniq(values: string[]): string[] {
  const seen = new Set<string>();
  return values.filter((v) => {
    const k = v.toLowerCase();
    if (!v || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** "Site" + "Business: a small cafe called Bean There" -> "Site for a small cafe called Bean There". */
function projectLine(points: Point[]): string {
  const built = uniq(points.filter((p) => !p.business).map(fieldText));
  const business = points.filter((p) => p.business && !built.some((b) => saysBusiness(b, p))).map((p) => fieldText(p).replace(/^Business:\s*/i, ''));
  if (!built.length || !business.length) return [...built, ...business.map(upperFirst)].join('; ');
  const [first, ...rest] = built;
  // "Website with course fees" + the business: "Website for a driving school with course fees"
  const extra = /\s+with\s/i.exec(first);
  if (extra && !/\sfor\s/i.test(first)) return [`${first.slice(0, extra.index)} for ${business[0]}${first.slice(extra.index)}`, ...rest].join('; ');
  return [/(?<![\p{L}])for(?![\p{L}])/iu.test(first) ? `${first} (${business[0]})` : `${first} for ${business[0]}`, ...rest].join('; ');
}

const upperFirst = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** True when the project line already names the business: most of its words are in it. */
function saysBusiness(line: string, p: Point): boolean {
  const words = p.quote.toLowerCase().match(/[\p{L}\d]{3,}/gu) ?? [];
  const has = new Set(line.toLowerCase().match(/[\p{L}\d]{3,}/gu) ?? []);
  return words.filter((w) => has.has(w)).length >= words.length * 0.6;
}

/** "4 pages" first, then the pages that were named. */
const countFirst = (points: Point[]) => [...points].sort((a, b) => Number(/\d/.test(b.statement)) - Number(/\d/.test(a.statement)));

/** The go-live date first, then the event behind it. */
const goLiveFirst = (points: Point[]) => [...points].sort((a, b) => Number(isGoLive(b.quote)) - Number(isGoLive(a.quote)));

function deliverablesFrom(confirmed: Point[]): BriefItem[] {
  const items: { text: string; pointIds: string[] }[] = [];
  const add = (text: string, p: Point) => {
    const existing = items.find((i) => i.text.toLowerCase() === text.toLowerCase());
    if (existing) existing.pointIds.push(p.id);
    else items.push({ text, pointIds: [p.id] });
  };
  for (const p of confirmed.filter((x) => x.decision === 1 && !x.business)) add(fieldText(p), p);

  const pagePoints = confirmed.filter((x) => x.decision === 2);
  const named = pagePoints.filter((p) => /^pages:/i.test(p.statement));
  for (const p of named) {
    for (const name of fieldText(p).split(/\s*,\s*/).filter(Boolean)) {
      add(/page$/i.test(name) ? name : `${name} page`, p);
    }
  }
  if (!named.length) for (const p of pagePoints) add(fieldText(p), p);

  for (const p of confirmed.filter((x) => x.decision === 3)) add(fieldText(p), p);
  for (const p of confirmed.filter((x) => x.decision === 'other' && /^languages:/i.test(x.statement))) {
    add(`Site content in ${fieldText(p)}`, p);
  }
  return items.map((i, n) => ({ id: `d${n + 1}`, text: i.text, included: true, pointIds: i.pointIds }));
}

export function buildBrief(analysis: Analysis): Brief {
  const confirmed = analysis.points.filter((p) => p.label === 'Confirmed');

  const fields: BriefField[] = CHECKLIST.map((item) => {
    const mine = confirmed.filter((p) => p.decision === item.id);
    return {
      key: `f${item.id}`,
      decision: item.id,
      label: item.short,
      value: item.id === 1 ? projectLine(mine) : uniq(item.id === 4 ? goLiveFirst(mine).map(fieldText) : item.id === 2 ? countFirst(mine).map(fieldText) : mine.map(fieldText)).join('; '),
      pointIds: mine.map((p) => p.id),
    };
  });
  // finish lines have their own section, so they never become "Other details"
  const other = confirmed.filter((p) => p.decision === 'other' && !p.finish);
  if (other.length) {
    fields.push({
      key: 'fother',
      decision: 'other',
      label: 'Other details',
      value: uniq(other.map(fieldText)).join('; '),
      pointIds: other.map((p) => p.id),
    });
  }

  const notIncluded = analysis.points
    .filter((p) => p.label === 'Excluded')
    .map((p, n) => ({ id: `x${n + 1}`, text: fieldText(p), included: true, pointIds: [p.id] }));

  const questions = analysis.questions
    .slice(0, 5)
    .map((q, n) => ({ id: `q${n + 1}`, text: q.text, included: true, pointIds: [], decision: q.decision, pointId: q.pointId }));

  return {
    title: fields[0].value || 'Project brief',
    fields,
    deliverables: deliverablesFrom(confirmed),
    notIncluded,
    questions,
  };
}

export type CopyFormat = 'whatsapp' | 'text';

export const FINISH_HEADING = 'To agree what "done" means (optional)';

/** Finish-line lines for a copied message: open ones numbered after the questions, agreed ones as bullets. */
function finishBlock(finish: FinishLine[], firstNumber: number, format: CopyFormat): string[] {
  const wa = format === 'whatsapp';
  const heading = (s: string) => (wa ? `*${s}*` : s.toUpperCase());
  const out: string[] = [];
  const open = finish.filter((f) => f.status === 'tbc');
  const agreed = finish.filter((f) => f.status === 'confirmed');
  if (open.length) {
    out.push('', heading(FINISH_HEADING));
    open.forEach((f, i) => out.push(`${firstNumber + i}. ${f.feature}: ${f.question}`));
  }
  if (agreed.length) {
    out.push('', heading('Agreed finish lines'));
    for (const f of agreed) out.push(`${wa ? '•' : '-'} ${f.feature}: ${f.quote}`);
  }
  return out;
}

/**
 * Format the brief for pasting: WhatsApp uses *bold* headings; neither uses tables. `finish`: the
 * finish lines to include (open ones are numbered after the questions, so numbered replies match).
 */
export function formatBrief(brief: Brief, format: CopyFormat, finish: FinishLine[] = []): string {
  const wa = format === 'whatsapp';
  const heading = (s: string) => (wa ? `*${s}*` : s.toUpperCase());
  const label = (s: string) => (wa ? `*${s}:*` : `${s}:`);
  const bullet = wa ? '•' : '-';
  const clean = (s: string) => s.replace(/\s*\n\s*/g, ' ').trim();

  const lines: string[] = [];
  lines.push(wa ? `*Brief: ${clean(brief.title) || 'Project brief'}*` : `BRIEF: ${clean(brief.title) || 'Project brief'}`);
  lines.push('');
  for (const f of brief.fields) {
    lines.push(`${label(f.label)} ${clean(f.value) || TBC}`);
  }

  const deliverables = brief.deliverables.filter((d) => d.included && d.text.trim());
  if (deliverables.length) {
    lines.push('', heading('Deliverables'));
    for (const d of deliverables) lines.push(`${bullet} ${clean(d.text)}`);
  }

  const notIncluded = brief.notIncluded.filter((d) => d.text.trim());
  if (notIncluded.length) {
    lines.push('', heading('Not included'));
    for (const d of notIncluded) lines.push(`${bullet} ${clean(d.text)}`);
  }

  const questions = brief.questions.filter((q) => q.text.trim());
  if (questions.length) {
    lines.push('', heading('Questions'));
    questions.forEach((q, i) => lines.push(`${i + 1}. ${clean(q.text)}`));
  }
  lines.push(...finishBlock(finish, questions.length + 1, format));
  if (questions.length || finish.some((f) => f.status === 'tbc')) lines.push('', CLOSING_LINE);
  return lines.join('\n');
}

export const FOLLOW_UP_OPENING = 'Thanks! Just a few things still open:';

/** The follow-up after a client reply: only the questions still open, numbered again. */
export function formatFollowUp(brief: Brief, format: CopyFormat, finish: FinishLine[] = []): string {
  const questions = brief.questions.filter((q) => q.text.trim());
  const opening = format === 'whatsapp' ? `*${FOLLOW_UP_OPENING}*` : FOLLOW_UP_OPENING;
  const open = finish.filter((f) => f.status === 'tbc');
  return [
    opening,
    '',
    ...questions.map((q, i) => `${i + 1}. ${q.text.replace(/\s*\n\s*/g, ' ').trim()}`),
    ...finishBlock(open, questions.length + 1, format),
    '',
    CLOSING_LINE,
  ].join('\n');
}

/**
 * The questions exactly as they go out in a copied message, in order (kept to read numbered replies). A
 * question the user rewrote into something else ("Which area is your salon in?") is no longer about its old
 * decision, so the answer is not filed there. `auto` has the questions as the app wrote them.
 */
export function snapshotQuestions(brief: Brief, finish: FinishLine[] = [], auto?: Brief): SentQuestion[] {
  const about = (q: BriefItem) => typeof q.decision !== 'number' || !auto || auto.questions.some((a) => a.text === q.text) || isCovered(q.decision, q.text);
  const questions: SentQuestion[] = brief.questions
    .filter((q) => q.text.trim())
    .map((q) => (about(q) ? { text: q.text.trim(), decision: q.decision ?? null, ...(q.pointId ? { pointId: q.pointId } : {}) } : { text: q.text.trim(), decision: null }));
  const open: SentQuestion[] = finish
    .filter((f) => f.status === 'tbc')
    .map((f) => ({ text: `${f.feature}: ${f.question}`, decision: 'other', finish: f.key }));
  return [...questions, ...open];
}

/** Which parts of the brief the user changed by hand. A client reply never overwrites them. */
export interface BriefEdits {
  title?: boolean;
  /** Field keys the user edited. */
  fields: string[];
  deliverables?: boolean;
  notIncluded?: boolean;
}

export const NO_EDITS: BriefEdits = { fields: [] };

/** Record what changed between two versions of the brief (one edit by the user). */
export function trackEdits(edits: BriefEdits, before: Brief, after: Brief): BriefEdits {
  const out: BriefEdits = { ...edits, fields: [...edits.fields] };
  if (before.title !== after.title) out.title = true;
  for (const f of after.fields) {
    const old = before.fields.find((x) => x.key === f.key);
    if (old && old.value !== f.value && !out.fields.includes(f.key)) out.fields.push(f.key);
  }
  const same = (a: BriefItem[], b: BriefItem[]) => JSON.stringify(a.map((i) => [i.text, i.included])) === JSON.stringify(b.map((i) => [i.text, i.included]));
  if (!same(before.deliverables, after.deliverables)) out.deliverables = true;
  if (!same(before.notIncluded, after.notIncluded)) out.notIncluded = true;
  return out;
}

/**
 * The brief after a client reply. Parts the user never edited take the new values. Edited parts are
 * kept as the user wrote them: an edited field or title only gets a suggestion when the reply
 * changes what the brief would say; edited lists keep the user's items and gain new ones. When the
 * open questions change they are replaced (they become the follow-up). Without a new reply (`sameMessages`:
 * the AI improved the last message, or the user picked a value) the user's own questions stay.
 */
export function mergeBrief(current: Brief, prevAuto: Brief, nextAuto: Brief, edits: BriefEdits, sameMessages = false): Brief {
  const differs = (a: string, b: string) => a.trim().toLowerCase() !== b.trim().toLowerCase();
  const suggest = (mine: string, before: string, next: string, old?: string) => {
    if (!next.trim() || !differs(next, mine)) return undefined;
    // the reply changed what the brief would say, or an earlier suggestion is still waiting
    return differs(next, before) ? next : old;
  };
  const title = edits.title ? current.title : nextAuto.title;
  const titleSuggestion = edits.title ? suggest(current.title, prevAuto.title, nextAuto.title, current.titleSuggestion) : undefined;
  const fields: BriefField[] = nextAuto.fields.map((f) => {
    if (!edits.fields.includes(f.key)) return f;
    const mine = current.fields.find((x) => x.key === f.key);
    const before = prevAuto.fields.find((x) => x.key === f.key)?.value ?? '';
    const value = mine?.value ?? '';
    return { ...f, value, suggestion: suggest(value, before, f.value, mine?.suggestion) };
  });
  // an edited field the new brief no longer has ("Other details") stays as the user wrote it
  for (const f of current.fields) {
    if (edits.fields.includes(f.key) && !fields.some((x) => x.key === f.key)) fields.push({ ...f, suggestion: undefined });
  }
  const mergeList = (mine: BriefItem[], before: BriefItem[], next: BriefItem[], edited: boolean | undefined, prefix: string) => {
    if (!edited) return next;
    const known = new Set([...mine, ...before].map((i) => i.text.trim().toLowerCase()));
    const fresh = next.filter((i) => !known.has(i.text.trim().toLowerCase()));
    // an item the app wrote and no longer stands behind (the client dropped it) goes; the user's own stay
    const key = (i: BriefItem) => i.text.trim().toLowerCase();
    const gone = new Set(before.map(key).filter((k) => !next.some((i) => key(i) === k)));
    return [...mine.filter((i) => !gone.has(key(i))), ...fresh.map((i, n) => ({ ...i, id: `${prefix}-r${Date.now().toString(36)}-${n}` }))];
  };
  return {
    title,
    ...(titleSuggestion ? { titleSuggestion } : {}),
    fields,
    deliverables: mergeList(current.deliverables, prevAuto.deliverables, nextAuto.deliverables, edits.deliverables, 'd'),
    notIncluded: mergeList(current.notIncluded, prevAuto.notIncluded, nextAuto.notIncluded, edits.notIncluded, 'x'),
    // new open questions replace the old ones (they become the follow-up); otherwise the user's stay
    questions: sameTexts(prevAuto.questions, nextAuto.questions) ? current.questions : sameMessages ? mergeQuestions(current.questions, prevAuto.questions, nextAuto.questions) : nextAuto.questions,
  };
}

/** The new questions, with the ones the user wrote, rewrote or deleted left as the user has them. */
function mergeQuestions(mine: BriefItem[], before: BriefItem[], next: BriefItem[]): BriefItem[] {
  const has = (list: BriefItem[], q: BriefItem) => list.some((x) => x.text === q.text);
  const own = mine.filter((q) => !has(before, q));
  const deleted = before.filter((q) => !has(mine, q));
  if (!own.length && !deleted.length) return next;
  const kept = mine.filter((q) => has(own, q) || has(next, q));
  const taken = new Set([...own, ...deleted].map((q) => q.decision).filter((d) => typeof d === 'number'));
  const ids = new Set(kept.map((q) => q.id));
  const fresh = next
    .filter((q) => !has(kept, q) && !has(deleted, q) && !(typeof q.decision === 'number' && taken.has(q.decision)))
    .map((q) => (ids.has(q.id) ? { ...q, id: `${q.id}-ai` } : q));
  return [...kept, ...fresh.slice(0, Math.max(0, 5 - kept.length))];
}

const sameTexts = (a: BriefItem[], b: BriefItem[]) => a.length === b.length && a.every((x, i) => x.text === b[i].text);

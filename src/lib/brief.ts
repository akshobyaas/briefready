/**
 * Draft brief: built only from Confirmed points (and the client's own "not wanted" list).
 * Every checklist item without a Confirmed point shows "To be confirmed".
 * Pure functions; the Brief screen edits the returned object and formats it for copying.
 */

import { CHECKLIST } from './checklist';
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
}

export interface BriefItem {
  id: string;
  text: string;
  /** Deliverables only: whether it is included when copying. */
  included: boolean;
  pointIds: string[];
}

export interface Brief {
  title: string;
  fields: BriefField[];
  deliverables: BriefItem[];
  notIncluded: BriefItem[];
  questions: BriefItem[];
}

const PREFIX_RE = /^(?:budget|deadline|pages|design|domain|languages):\s*/i;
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

function deliverablesFrom(confirmed: Point[]): BriefItem[] {
  const items: { text: string; pointIds: string[] }[] = [];
  const add = (text: string, p: Point) => {
    const existing = items.find((i) => i.text.toLowerCase() === text.toLowerCase());
    if (existing) existing.pointIds.push(p.id);
    else items.push({ text, pointIds: [p.id] });
  };
  for (const p of confirmed.filter((x) => x.decision === 1)) add(fieldText(p), p);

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
      value: uniq(mine.map(fieldText)).join('; '),
      pointIds: mine.map((p) => p.id),
    };
  });
  const other = confirmed.filter((p) => p.decision === 'other');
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

  const questions = analysis.questions.slice(0, 5).map((q, n) => ({ id: `q${n + 1}`, text: q.text, included: true, pointIds: [] }));

  return {
    title: fields[0].value || 'Project brief',
    fields,
    deliverables: deliverablesFrom(confirmed),
    notIncluded,
    questions,
  };
}

export type CopyFormat = 'whatsapp' | 'text';

/** Format the brief for pasting: WhatsApp uses *bold* headings; neither uses tables. */
export function formatBrief(brief: Brief, format: CopyFormat): string {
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
    lines.push('', CLOSING_LINE);
  }
  return lines.join('\n');
}

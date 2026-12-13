/**
 * Splits the client's text into segments for highlighting the quoted phrases. Pure function.
 * Where quotes overlap, one colour is shown per segment: Unclear wins over Excluded, which wins
 * over Confirmed, so a vague word inside a Confirmed quote still shows as unclear.
 */

import { findQuote } from './normalize';
import type { Label, Point } from './types';

export interface HighlightSegment {
  text: string;
  /** The label whose colour this segment shows, or null for plain text. */
  label: Label | null;
  /** Every point whose quote covers this segment (for the "tapped point" outline). */
  ids: string[];
}

const PRIORITY: Record<Label, number> = { Unclear: 3, Excluded: 2, Confirmed: 1 };

export function highlightSegments(text: string, points: Point[]): HighlightSegment[] {
  const marks: { start: number; end: number; id: string; label: Label }[] = [];
  for (const p of points) {
    const span = findQuote(text, p.quote);
    if (span) marks.push({ ...span, id: p.id, label: p.label });
  }
  const cuts = new Set<number>([0, text.length]);
  for (const m of marks) {
    cuts.add(m.start);
    cuts.add(m.end);
  }
  const sorted = [...cuts].sort((a, b) => a - b);
  const out: HighlightSegment[] = [];
  for (let i = 0; i < sorted.length - 1; i++) {
    const s = sorted[i];
    const e = sorted[i + 1];
    if (e <= s) continue;
    const covering = marks.filter((m) => m.start <= s && e <= m.end);
    const top = covering.reduce<Label | null>((best, m) => (!best || PRIORITY[m.label] > PRIORITY[best] ? m.label : best), null);
    out.push({ text: text.slice(s, e), label: top, ids: covering.map((m) => m.id) });
  }
  return out;
}

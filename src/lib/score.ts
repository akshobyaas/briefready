/**
 * Weighted quote-readiness score (Improvement 2). A guide, not a measure: the weights reflect how
 * much each open decision can change price, timeline or scope (ROUND3.md section 3). Pure functions.
 */

import type { Affects, Analysis, DecisionStatus } from './types';

/** Weight of each checklist decision; the total is 100. */
export const WEIGHTS: Record<number, number> = { 1: 15, 2: 15, 3: 15, 4: 12, 5: 13, 6: 6, 7: 4, 8: 5, 9: 7, 10: 4, 11: 2, 12: 2 };

/** How much of a decision's weight each state earns. */
export const STATE_FACTOR: Record<DecisionStatus, number> = { settled: 1, unclear: 0.4, mentioned: 0.3, changed: 0, missing: 0 };

export interface ScoreRow {
  id: number;
  title: string;
  weight: number;
  status: DecisionStatus;
  /** Share of the weight earned, 0-1. */
  factor: number;
  earned: number;
  blocker: boolean;
  affects: Affects[];
}

export interface Score {
  /** 0-100, rounded. */
  total: number;
  rows: ScoreRow[];
  /** Ready to quote only when every blocker is settled, however high the score. */
  ready: boolean;
  openBlockers: number;
  /** The open decision with the most weight still missing (ties: lower number), or null when all are settled. */
  askFirst: ScoreRow | null;
  /** How settled price, timeline and scope are, 0-100 each. */
  impact: Record<Affects, number>;
}

/**
 * The score for a review. `finishShare` (0-1) is the share of finish lines confirmed: confirmed finish
 * lines count toward decision 10 ("what counts as done").
 */
export function computeScore(analysis: Analysis, finishShare = 0): Score {
  const rows: ScoreRow[] = analysis.decisions.map((d) => {
    const weight = WEIGHTS[d.item.id] ?? 0;
    let factor = STATE_FACTOR[d.status];
    if (d.item.id === 10) factor = Math.max(factor, Math.min(1, Math.max(0, finishShare)));
    return { id: d.item.id, title: d.item.title, weight, status: d.status, factor, earned: weight * factor, blocker: d.item.blocker, affects: d.item.affects };
  });
  const total = Math.round(rows.reduce((s, r) => s + r.earned, 0));
  const open = rows.filter((r) => r.factor < 1);
  const askFirst = open.reduce<ScoreRow | null>((best, r) => {
    const gap = r.weight - r.earned;
    if (!best) return r;
    const bestGap = best.weight - best.earned;
    return gap > bestGap + 1e-9 || (Math.abs(gap - bestGap) < 1e-9 && r.id < best.id) ? r : best;
  }, null);
  const impact = {} as Record<Affects, number>;
  for (const a of ['Price', 'Timeline', 'Scope'] as Affects[]) {
    const mine = rows.filter((r) => r.affects.includes(a));
    const w = mine.reduce((s, r) => s + r.weight, 0);
    impact[a] = w ? Math.round((100 * mine.reduce((s, r) => s + r.earned, 0)) / w) : 100;
  }
  const blockers = rows.filter((r) => r.blocker);
  return {
    total,
    rows,
    ready: blockers.every((r) => r.status === 'settled'),
    openBlockers: blockers.filter((r) => r.status !== 'settled').length,
    askFirst,
    impact,
  };
}

import { describe, expect, it } from 'vitest';
import { analyzeWithAi, buildQuestions, computeDecisions, dedupeUnclear } from './analyze';
import { EXAMPLES } from './examples';
import type { Point } from './types';

const pt = (p: Partial<Point> & Pick<Point, 'label' | 'quote' | 'decision'>): Point => ({
  id: p.quote, statement: p.quote, source: 'ai', question: `About "${p.quote}"?`, reason: 'vague', ...p,
});
const ex = (n: number) => EXAMPLES[n - 1].text;

describe('dedupeUnclear', () => {
  const text = 'I need a simple website like Amazon for my clothing business. It should be affordable.';

  it('keeps one of two Unclear points with the same decision and overlapping quotes', () => {
    const ai = pt({ label: 'Unclear', decision: 1, quote: 'simple website like Amazon for my clothing business' });
    const rule = pt({ label: 'Unclear', decision: 1, quote: 'like Amazon', source: 'rule' });
    const out = dedupeUnclear([ai, rule], text);
    expect(out).toHaveLength(1);
    // the rule point carries the specific reason and question, so it is the one kept
    expect(out[0].source).toBe('rule');
  });

  it('keeps both when the decisions differ or the quotes do not overlap', () => {
    const a = pt({ label: 'Unclear', decision: 1, quote: 'like Amazon' });
    const b = pt({ label: 'Unclear', decision: 7, quote: 'simple' });
    const c = pt({ label: 'Unclear', decision: 1, quote: 'affordable' });
    expect(dedupeUnclear([a, b, c], text)).toHaveLength(3);
  });

  it('never merges Confirmed or Excluded points', () => {
    const a = pt({ label: 'Confirmed', decision: 1, quote: 'website' });
    const b = pt({ label: 'Confirmed', decision: 1, quote: 'simple website' });
    expect(dedupeUnclear([a, b], text)).toHaveLength(2);
  });

  it('prefers the special rule check (tight deadline) over an AI point on the same words', () => {
    const { analysis } = analyzeWithAi(ex(6), [pt({ label: 'Unclear', decision: 4, quote: 'by this Saturday' })]);
    const deadline = analysis.points.filter((p) => p.label === 'Unclear' && p.decision === 4);
    expect(deadline).toHaveLength(1);
    expect(deadline[0].statement).toMatch(/very tight/);
  });

  it('shows no duplicate Unclear points for example 2 with typical AI output', () => {
    const { analysis } = analyzeWithAi(ex(2), [
      pt({ label: 'Unclear', decision: 1, quote: 'I need a simple website like Amazon for my clothing business.' }),
      pt({ label: 'Unclear', decision: 5, quote: 'It should be affordable' }),
      pt({ label: 'Unclear', decision: 4, quote: 'ready next week.' }),
    ]);
    const unclear = analysis.points.filter((p) => p.label === 'Unclear');
    const byDecision = new Map<string, number>();
    for (const p of unclear) byDecision.set(String(p.decision), (byDecision.get(String(p.decision)) ?? 0) + 1);
    // decision 1 has only "like Amazon"; "simple" stays as a separate design (7) point
    expect(unclear.filter((p) => p.decision === 1).map((p) => p.quote)).toEqual(['like Amazon']);
    expect([...byDecision.values()].every((n) => n === 1)).toBe(true);
  });
});

describe('one question per decision', () => {
  it('asks only one question for a decision with several Unclear points', () => {
    const points = [
      pt({ label: 'Unclear', decision: 4, quote: 'next week' }),
      pt({ label: 'Unclear', decision: 4, quote: 'ASAP' }),
      pt({ label: 'Unclear', decision: 5, quote: 'cheap' }),
    ];
    const qs = buildQuestions(points, computeDecisions(points, 'next week ASAP cheap'));
    expect(qs.filter((q) => q.decision === 4)).toHaveLength(1);
    const decisions = qs.map((q) => String(q.decision));
    expect(new Set(decisions).size).toBe(decisions.length);
  });

  it('keeps the guest-checkout question for the contradiction example', () => {
    const { analysis } = analyzeWithAi(ex(5), [pt({ label: 'Unclear', decision: 3, quote: 'they must log in' })]);
    const feature = analysis.questions.filter((q) => q.decision === 3);
    expect(feature).toHaveLength(1);
    expect(feature[0].text).toMatch(/guests/);
  });

  it.each(EXAMPLES.map((e, i) => [i + 1, e.text]))('example %i asks at most one question per decision', (_n, text) => {
    const { analysis } = analyzeWithAi(text as string, []);
    const decisions = analysis.questions.map((q) => String(q.decision));
    expect(new Set(decisions).size).toBe(decisions.length);
  });
});

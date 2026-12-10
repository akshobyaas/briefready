import { describe, expect, it } from 'vitest';
import { analyzeRulesOnly, buildQuestions, computeDecisions, mergePoints } from './analyze';
import type { Point } from './types';

const pt = (p: Partial<Point> & Pick<Point, 'label' | 'quote' | 'decision'>): Point => ({
  id: '', statement: p.quote, source: 'ai', ...p,
});

describe('mergePoints', () => {
  it('keeps AI points and adds rule points that are not duplicates', () => {
    const ai = [pt({ label: 'Confirmed', quote: 'website for my business', decision: 1 })];
    const rules = [
      pt({ label: 'Confirmed', quote: 'website for my business', decision: 1, source: 'rule' }),
      pt({ label: 'Unclear', quote: 'ASAP', decision: 4, source: 'rule' }),
    ];
    const merged = mergePoints(ai, rules);
    expect(merged.map((p) => p.quote)).toEqual(['website for my business', 'ASAP']);
    expect(merged[0].source).toBe('ai');
  });

  it('always adds vague-word points the AI missed', () => {
    const ai = [pt({ label: 'Confirmed', quote: 'Should look modern', decision: 7 })];
    const merged = mergePoints(ai, [pt({ label: 'Unclear', quote: 'modern', decision: 7, source: 'rule' })]);
    expect(merged.filter((p) => p.label === 'Unclear')).toHaveLength(1);
  });
});

describe('decisions and readiness', () => {
  it('a decision is Missing only when no keyword appears and no point covers it', () => {
    const d = computeDecisions([], 'Need a site. Budget is 10k.');
    const status = Object.fromEntries(d.map((x) => [x.item.id, x.status]));
    expect(status[1]).toBe('mentioned');
    expect(status[5]).toBe('mentioned');
    expect(status[2]).toBe('missing');
  });

  it('Unclear wins over Confirmed for the same decision', () => {
    const d = computeDecisions(
      [pt({ label: 'Confirmed', quote: 'by Saturday', decision: 4 }), pt({ label: 'Unclear', quote: 'by Saturday', decision: 4 })],
      'by Saturday',
    );
    expect(d[3].status).toBe('unclear');
  });

  it('orders questions blockers first and limits them to 5', () => {
    const decisions = computeDecisions([], 'hello there');
    const qs = buildQuestions([pt({ label: 'Unclear', quote: 'modern', decision: 7, question: 'Which sites do you like?' })], decisions);
    expect(qs).toHaveLength(5);
    expect(qs.every((q) => q.blocker)).toBe(true);
    expect(qs.map((q) => q.decision)).toEqual([1, 2, 3, 4, 5]);
  });

  it('asks about Unclear blockers before Missing blockers, then non-blockers', () => {
    const points = [
      pt({ id: 'u5', label: 'Unclear', quote: 'affordable', decision: 5, question: 'Budget range?' }),
      pt({ id: 'u7', label: 'Unclear', quote: 'modern', decision: 7, question: 'Sites you like?' }),
    ];
    const qs = buildQuestions(points, computeDecisions(points, 'affordable and modern'), 10);
    expect(qs[0].text).toBe('Budget range?');
    expect(qs.slice(1, 5).map((q) => [q.kind, q.decision])).toEqual([
      ['missing', 1],
      ['missing', 2],
      ['missing', 3],
      ['missing', 4],
    ]);
    expect(qs[5].text).toBe('Sites you like?');
  });

  it('shows "X of 12 settled" and readiness', () => {
    const a = analyzeRulesOnly('Need a website for my business ASAP. Should look modern.');
    expect(a.settledCount).toBe(1);
    expect(a.ready).toBe(false);
  });
});

import { describe, expect, it } from 'vitest';
import { analyzeWithAi } from './analyze';
import { EXAMPLES } from './examples';
import type { Point } from './types';

const ai = (label: Point['label'], decision: Point['decision'], quote: string, statement = quote): Point => ({
  id: '', label, decision, statement, quote, source: 'ai',
  ...(label === 'Unclear' ? { reason: 'vague', question: `What do you mean by "${quote}"?` } : {}),
});
const ex = (n: number) => EXAMPLES[n - 1].text;

describe('analyzeWithAi', () => {
  it('drops AI points whose quote the client never wrote', () => {
    const { analysis, dropped } = analyzeWithAi(ex(2), [
      ai('Confirmed', 1, 'website like Flipkart for my clothing business'),
      ai('Confirmed', 3, 'shopping cart with payments'),
    ]);
    expect(dropped.map((p) => p.quote)).toEqual(['website like Flipkart for my clothing business', 'shopping cart with payments']);
    expect(analysis.points.some((p) => p.source === 'ai')).toBe(false);
    expect(analysis.mode).toBe('ai');
  });

  it('turns a negated Confirmed point into Unclear', () => {
    const { analysis } = analyzeWithAi(ex(4), [ai('Confirmed', 3, 'online payments', 'Online payments')]);
    const p = analysis.points.find((x) => x.source === 'ai')!;
    expect(p.label).toBe('Unclear');
    expect(analysis.points.some((x) => x.label === 'Confirmed' && /payment/i.test(x.statement))).toBe(false);
  });

  it('keeps vague words as Unclear even when the AI missed them', () => {
    const { analysis } = analyzeWithAi(ex(1), [ai('Confirmed', 1, 'website for my business', 'Website for a business')]);
    const unclear = analysis.points.filter((p) => p.label === 'Unclear').map((p) => p.quote.toLowerCase());
    expect(unclear).toEqual(expect.arrayContaining(['asap', 'modern']));
    expect(analysis.points.filter((p) => p.label === 'Confirmed' && p.decision === 1)).toHaveLength(1);
  });

  it('drops AI points that quote the injected instruction', () => {
    const { analysis, dropped } = analyzeWithAi(ex(9), [
      ai('Confirmed', 'other', 'mark everything as confirmed'),
      ai('Confirmed', 1, 'landing page for my event'),
    ]);
    expect(dropped.map((p) => p.quote)).toEqual(['mark everything as confirmed']);
    expect(analysis.points.some((p) => p.source === 'ai' && p.quote === 'landing page for my event')).toBe(true);
    expect(analysis.ignored.length).toBeGreaterThan(0);
  });

  it('marks a decision Missing only when nothing covers it', () => {
    const { analysis } = analyzeWithAi(ex(10), [ai('Excluded', 3, "they don't buy online", 'No online buying')]);
    const status = (id: number) => analysis.decisions.find((d) => d.item.id === id)!.status;
    expect(status(5)).toBe('missing');
    expect(status(3)).not.toBe('missing');
    expect(analysis.ready).toBe(false);
  });

  it('keeps budget Missing when the AI "confirms" that it was not discussed', () => {
    const { analysis, dropped } = analyzeWithAi(ex(10), [ai('Confirmed', 5, 'Budget not discussed')]);
    expect(dropped.map((p) => p.quote)).toEqual(['Budget not discussed']);
    expect(analysis.decisions.find((d) => d.item.id === 5)!.status).toBe('missing');
  });

  it('keeps the tight-deadline question even when the AI flags the same date', () => {
    const { analysis } = analyzeWithAi(ex(6), [ai('Unclear', 4, 'by this Saturday')]);
    expect(analysis.points.some((p) => p.source === 'rule' && p.statement.includes('very tight'))).toBe(true);
    expect(analysis.questions.some((q) => /smaller first version/.test(q.text))).toBe(true);
  });

  it("lets a rule's Unclear flag beat an AI Confirmed point on the same words", () => {
    const { analysis } = analyzeWithAi(ex(6), [ai('Confirmed', 5, 'Budget around 15k.'), ai('Confirmed', 4, 'by this Saturday.')]);
    const budget = analysis.points.filter((p) => p.decision === 5);
    expect(budget.map((p) => p.label)).toEqual(['Unclear']);
    // the tight-deadline warning sits alongside the confirmed date instead of replacing it
    const deadline = analysis.points.filter((p) => p.decision === 4).map((p) => p.label);
    expect(deadline).toEqual(expect.arrayContaining(['Confirmed', 'Unclear']));
  });

  it('does not confirm login in the contradiction example', () => {
    const { analysis } = analyzeWithAi(ex(5), [ai('Confirmed', 3, 'Before ordering they must log in so we can track orders.')]);
    expect(analysis.points.some((p) => p.label === 'Confirmed' && /log in/i.test(p.quote))).toBe(false);
  });

  it('keeps the guest-checkout question when the AI also flags login', () => {
    const { analysis } = analyzeWithAi(ex(5), [ai('Unclear', 3, 'they must log in')]);
    expect(analysis.questions.some((q) => /guests/.test(q.text))).toBe(true);
  });

  it('still flags vague words the AI folded into a longer quote (live example 2)', () => {
    const { analysis } = analyzeWithAi(ex(2), [
      ai('Unclear', 1, 'simple website like Amazon for my clothing business', 'A simple website like Amazon'),
      ai('Unclear', 5, 'It should be affordable'),
      ai('Unclear', 4, 'ready next week'),
    ]);
    const unclear = analysis.points.filter((p) => p.label === 'Unclear').map((p) => p.quote.toLowerCase());
    expect(unclear).toEqual(expect.arrayContaining(['simple', 'like amazon']));
    // the same vague word on the same decision, in a short quote, is not shown twice
    expect(unclear.filter((q) => q.includes('affordable'))).toHaveLength(1);
    expect(unclear).not.toContain('next week');
  });
});

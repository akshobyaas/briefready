/** Fixes found by testing fresh requests on the live site: size words, ₹ budgets, keyword scope, mentioned items. */
import { describe, expect, it } from 'vitest';
import { analyzeRulesOnly, analyzeWithAi } from './analyze';
import { coveringKeyword, isCovered } from './checklist';
import { budgetQuestion, parseAmounts } from './ruleEngine';
import type { Point } from './types';
import { findVagueMatches } from './vagueWords';

const vague = (t: string) => findVagueMatches(t).map((m) => m.quote);

describe('size words describe the project, not other nouns', () => {
  it.each(['I run a small gym', 'a basic plan for members', 'our big family business', 'small changes to text'])('"%s" is not vague', (t) =>
    expect(vague(t)).toEqual([]),
  );
  it.each([
    ['Need a small website', 'small'],
    ['a basic 3-page site', 'basic'],
    ['a big e-commerce store', 'big'],
    ['small and simple website', 'small'],
  ])('"%s" flags "%s"', (t, word) => expect(vague(t)).toContain(word));
});

describe('budgets are in ₹', () => {
  it('parses amounts and ranges', () => {
    expect(parseAmounts('40-50k')).toEqual([40000, 50000]);
    expect(parseAmounts('budget around 10-12k')).toEqual([10000, 12000]);
    expect(parseAmounts('₹1.5 lakh')).toEqual([150000]);
    expect(parseAmounts('Rs 20,000 to 25,000')).toEqual([20000, 25000]);
    expect(parseAmounts('for 3 months, around 20k')).toEqual([20000]);
    expect(parseAmounts('affordable')).toBeNull();
  });

  it('asks whether the figure is a firm limit', () => {
    expect(budgetQuestion('40-50k')).toBe('Is ₹40,000–50,000 a firm limit, or can it go higher?');
    expect(budgetQuestion('₹1.5 lakh')).toBe('Is ₹1,50,000 a firm limit, or can it go higher?');
  });

  it('a plain range is Confirmed; "flexible" or "around" keeps it Unclear', () => {
    const plain = analyzeRulesOnly('Need a website. Budget 40-50k.');
    expect(plain.points.find((p) => p.decision === 5)?.label).toBe('Confirmed');
    for (const t of ['Need a website. Budget 40-50k, flexible.', 'Need a website. Budget around 40-50k.', 'Need a website. Budget is 40-50k but flexible.']) {
      const a = analyzeRulesOnly(t);
      expect(a.points.filter((p) => p.decision === 5).map((p) => p.label), t).toEqual(['Unclear']);
      expect(a.questions.find((q) => q.decision === 5)?.text, t).toBe('Is ₹40,000–50,000 a firm limit, or can it go higher?');
    }
  });

  it('replaces an AI question about currency', () => {
    const text = 'Need a website for my bakery, budget around 10-12k.';
    const ai: Point = {
      id: '', label: 'Unclear', decision: 5, statement: 'Budget range', quote: 'budget around 10-12k', source: 'ai',
      reason: 'Approximate.', question: 'Which currency does the 10-12k budget refer to? (e.g., USD, INR)',
    };
    const { analysis } = analyzeWithAi(text, [ai]);
    expect(analysis.questions.some((q) => /currenc|usd/i.test(q.text))).toBe(false);
    expect(analysis.questions.find((q) => q.decision === 5)?.text).toBe('Is ₹10,000–12,000 a firm limit, or can it go higher?');
  });
});

describe('checklist keywords are about the project, not the client\'s business', () => {
  it.each([
    [12, 'Members pay monthly fees.'],
    [12, 'We sell monthly passes.'],
    [10, 'The owner will approve the final design.'],
    [7, 'Dr. Rao approves the final design.'],
    [8, 'I am the owner of a gym.'],
    [1, 'Mr. Kumar runs a hardware store.'],
  ])('decision %i is not covered by "%s"', (id, t) => expect(coveringKeyword(id, t)).toBeNull());

  it.each([
    [3, 'Members can see class timings and pay fees.'],
    [3, 'Online membership for customers.'],
    [12, 'Monthly maintenance after launch.'],
    [12, 'My nephew will update the products.'],
    [10, 'It is done when the site is live and tested.'],
    [8, 'My partner will approve it.'],
    [1, 'An online store for my bakery.'],
  ])('decision %i is covered by "%s"', (id, t) => expect(isCovered(id, t)).toBe(true));
});

describe('items mentioned but not settled get a question', () => {
  it('"We don\'t have a logo yet" asks who designs the logo', () => {
    const a = analyzeRulesOnly("Need a website for my cafe. We don't have a logo yet.");
    expect(a.decisions[5].status).toBe('mentioned');
    expect(a.questions.find((q) => q.decision === 6)).toMatchObject({ kind: 'mentioned', text: 'Who will design the logo, and is it part of this project?' });
  });

  it('keeps blockers first, one per decision, and at most five', () => {
    const a = analyzeRulesOnly('Website for my salon with a few pages. We will decide colours later. Hosting to be sorted.');
    const qs = a.questions;
    expect(qs.length).toBeLessThanOrEqual(5);
    const ds = qs.map((q) => String(q.decision));
    expect(new Set(ds).size).toBe(ds.length);
    const firstNonBlocker = qs.findIndex((q) => !q.blocker);
    if (firstNonBlocker >= 0) expect(qs.slice(firstNonBlocker).every((q) => !q.blocker)).toBe(true);
  });

  it('asks mentioned items before missing ones of the same kind', () => {
    // pages are mentioned ("landing page") but not settled; features are missing: both blockers
    const a = analyzeRulesOnly('Landing page for my event on 25 Dec.');
    const order = a.questions.filter((q) => q.decision === 2 || q.decision === 3).map((q) => q.kind);
    expect(order).toEqual(['mentioned', 'missing']);
  });
});

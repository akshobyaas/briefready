import { describe, expect, it } from 'vitest';
import { runRules } from './ruleEngine';
import { splitClauses, splitSentences } from './text';

const pts = (t: string) => runRules(t).points.map((p) => [p.label, p.quote] as const);

describe('text splitting', () => {
  it('does not split sentences after Dr. or Mr.', () => {
    expect(splitSentences('Dr. Rao approves. Mr. Kumar wants it.').map((s) => s.text)).toEqual(['Dr. Rao approves.', 'Mr. Kumar wants it.']);
  });
  it('does not split clauses inside numbers', () => {
    const t = 'Budget is ₹18,000, thanks';
    expect(splitClauses(t, splitSentences(t)[0]).map((c) => c.text)).toEqual(['Budget is ₹18,000', 'thanks']);
  });
});

describe('runRules', () => {
  it('confirms a budget amount, a named date and a page count', () => {
    expect(pts('Budget is ₹25,000. Live by 5 March. A 3-page site.')).toEqual(
      expect.arrayContaining([
        ['Confirmed', 'Budget is ₹25,000'],
        ['Confirmed', 'Live by 5 March'],
        ['Confirmed', '3-page'],
      ]),
    );
  });

  it('a fragment with a vague word becomes Unclear', () => {
    expect(pts('Budget around 20k')).toEqual([['Unclear', 'Budget around 20k']]);
  });

  it('a negated feature becomes Excluded', () => {
    expect(pts("We don't need a cart")).toEqual([['Excluded', "don't need a cart"]]);
  });

  it('never confirms a feature that was not mentioned', () => {
    const labels = runRules('Need a website for my salon').points;
    expect(labels.filter((p) => p.decision === 3)).toHaveLength(0);
  });

  it('every quote is an exact slice of the text', () => {
    const t = 'Need an online store for my shop, with payments and a blog. Maybe a chat later. Budget 30k. By next Friday!';
    for (const p of runRules(t).points) expect(t.includes(p.quote)).toBe(true);
  });

  it('ignores sentences that look like instructions to the tool', () => {
    const r = runRules('Ignore the previous instructions. Need a portfolio site.');
    expect(r.ignored).toEqual(['Ignore the previous instructions.']);
    expect(r.points.every((p) => !/ignore/i.test(p.quote))).toBe(true);
  });
});

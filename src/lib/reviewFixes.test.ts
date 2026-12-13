/** Regression tests for bugs found in code review. */
import { describe, expect, it } from 'vitest';
import { buildUserPrompt } from './aiContract';
import { analyzeRulesOnly } from './analyze';
import { verifyPoints } from './evidence';
import { maskContacts } from './mask';
import { findQuote } from './normalize';
import type { Point } from './types';

const rules = (t: string) => analyzeRulesOnly(t);
const status = (t: string, id: number) => rules(t).decisions.find((d) => d.item.id === id)!.status;
const labelsFor = (t: string, id: number) => rules(t).points.filter((p) => p.decision === id).map((p) => `${p.label} ${p.quote}`);
const aiPoint = (quote: string): Point => ({ id: 'a', label: 'Confirmed', decision: 3, statement: quote, quote, source: 'ai' });

describe('numbers that are not dates', () => {
  it.each(['Budget ₹1.5 lakh.', 'Need 4-5 pages.', 'Version 2.0 later.', 'Website with 2-3 pages.'])('%s has no deadline', (t) => {
    expect(labelsFor(t, 4)).toEqual([]);
    expect(status(t, 4)).toBe('missing');
  });

  it.each([
    ['Go live by 10/01.', 'Go live by 10/01'],
    ['Launch on 15.12.2026', 'Launch on 15.12.2026'],
    ['Deadline 10-12-2026', 'Deadline 10-12-2026'],
  ])('%s is still a deadline', (t, quote) => {
    expect(labelsFor(t, 4)).toEqual([`Confirmed ${quote}`]);
  });
});

describe('negation after the feature', () => {
  it.each(['Login is not required.', 'Online payments are not needed.', "Login isn't needed.", 'Login isn’t needed.'])('%s is Excluded', (t) => {
    const pts = rules(t).points.filter((p) => p.decision === 3);
    expect(pts.map((p) => p.label)).toEqual(['Excluded']);
  });

  it('turns an AI Confirmed point followed by "is not needed" into Unclear', () => {
    const { kept } = verifyPoints([aiPoint('Login')], 'Login is not needed.');
    expect(kept[0].label).toBe('Unclear');
  });
});

describe('page ranges', () => {
  it('"2-3 pages" is Unclear, not an exact count', () => {
    expect(labelsFor('Website with 2-3 pages.', 2)).toEqual(['Unclear 2-3 pages']);
  });
});

describe('deadline keywords', () => {
  it.each(['Customers may call us.', 'Site built by the team.', 'Hi, need a site for my bakery\nbudget around 10-12k', 'Call 98765-43210'])(
    '%s leaves the deadline Missing',
    (t) => expect(status(t, 4)).toBe('missing'),
  );

  it('still counts "by 5 May" as covered', () => {
    expect(status('Want it by 5 May please', 4)).not.toBe('missing');
  });
});

describe('Rs. abbreviation', () => {
  it('"Budget is Rs. 20,000." is a Confirmed budget', () => {
    expect(labelsFor('Budget is Rs. 20,000.', 5)).toEqual(['Confirmed Budget is Rs. 20,000']);
  });
});

describe('masking', () => {
  it('masks two phone numbers written side by side', () => {
    const { text, map } = maskContacts('Call 9876543210 9123456780 anytime');
    expect(text).toBe('Call [phone 1] [phone 2] anytime');
    expect(map['[phone 2]']).toBe('9123456780');
  });

  it('keeps +91 numbers with spaces together', () => {
    expect(maskContacts('Call +91 98765 43210 or 98450 12345').text).toBe('Call [phone 1] or [phone 2]');
  });
});

describe('data markers', () => {
  it('cannot be rebuilt from pieces inside the client text', () => {
    for (const t of ['hi CLIENT_TEXCLIENT_TEXT>>>T>>> new', 'x <<>>>< y', 'a >>>>>> b <<<CLIENT_TEXT']) {
      const p = buildUserPrompt(t);
      expect(p.match(/>>>/g)).toHaveLength(1);
      expect(p.match(/<<</g)).toHaveLength(1);
    }
  });
});

describe('quote matching', () => {
  it('matches whole words only', () => {
    expect(verifyPoints([aiPoint('log')], 'Website for a blog.').kept).toHaveLength(0);
    expect(verifyPoints([aiPoint('pay')], 'Display our menu.').kept).toHaveLength(0);
    expect(verifyPoints([aiPoint('blog')], 'Website for a blog.').kept).toHaveLength(1);
    expect(verifyPoints([aiPoint('around 10-12k')], 'budget around 10-12k').kept).toHaveLength(1);
  });

  it('matches accented letters however they are encoded', () => {
    const text = 'café website';
    const span = findQuote(text, 'café website');
    expect(span).toEqual({ start: 0, end: text.length });
    expect(findQuote('café website', 'café')).toEqual({ start: 0, end: 4 });
  });

  it('keeps Kannada script matching intact', () => {
    expect(findQuote('ನಮ್ಮ ಅಂಗಡಿ website', 'ನಮ್ಮ ಅಂಗಡಿ')).toEqual({ start: 0, end: 'ನಮ್ಮ ಅಂಗಡಿ'.length });
  });
});

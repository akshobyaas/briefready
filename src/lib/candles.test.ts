/**
 * Live-site request: an online candle store. Checks that a vague word never sits inside a Confirmed
 * quote, and that a quote only settles the decisions whose keywords it contains.
 */
import { describe, expect, it } from 'vitest';
import { analyzeRulesOnly, analyzeWithAi, oneDecisionPerQuote, placeAiPoint } from './analyze';
import { NEW_REQUESTS } from './newRequests';
import { normalize } from './normalize';
import type { Analysis, Label, Point } from './types';
import { findVagueMatches } from './vagueWords';

const TEXT = NEW_REQUESTS.candles;
const ai = (label: Label, decision: number | 'other', quote: string, id = ''): Point => ({
  id, label, decision, statement: quote, quote, source: 'ai', ...(label === 'Unclear' ? { reason: 'r', question: 'q?' } : {}),
});
const dump = (a: Analysis) => a.points.map((p) => `${p.source} ${p.label} d${p.decision} "${p.quote}"`).join('\n');
const key = (q: string) => normalize(q).replace(/[\s.,;:!?]+$/, '');

/** Rules every analysis of this request must follow. */
function checkInvariants(a: Analysis) {
  // no vague word inside a Confirmed quote
  for (const p of a.points.filter((p) => p.label === 'Confirmed')) expect(findVagueMatches(p.quote), `${p.quote}\n${dump(a)}`).toEqual([]);
  // no quote both Confirmed and Unclear
  const unclear = new Set(a.points.filter((p) => p.label === 'Unclear' && !p.warning).map((p) => key(p.quote)));
  for (const p of a.points.filter((p) => p.label === 'Confirmed')) expect(unclear.has(key(p.quote)), `${p.quote}\n${dump(a)}`).toBe(false);
  // one quote settles at most one decision here (no quote has keywords for two)
  const byQuote = new Map<string, Set<string>>();
  for (const p of a.points.filter((p) => p.label !== 'Unclear')) byQuote.set(key(p.quote), (byQuote.get(key(p.quote)) ?? new Set()).add(String(p.decision)));
  for (const [q, ds] of byQuote) expect(ds.size, `${q}\n${dump(a)}`).toBe(1);
  // content is content, not support after launch
  expect(a.points.some((p) => p.decision === 12), dump(a)).toBe(false);
  expect(a.decisions[11].status).toBe('missing');
  expect(a.points.some((p) => p.label === 'Confirmed' && p.decision === 6 && /My sister will handle product photos/.test(p.quote)), dump(a)).toBe(true);
}

describe('candle store request', () => {
  it('rules only: expected points', () => {
    const a = analyzeRulesOnly(TEXT);
    checkInvariants(a);
    const has = (label: Label, d: number | 'other', q: string) => a.points.some((p) => p.label === label && p.decision === d && p.quote === q);
    expect(has('Confirmed', 1, 'online store for my handmade candles'), dump(a)).toBe(true);
    expect(has('Confirmed', 3, 'Customers should pay by UPI and cards'), dump(a)).toBe(true);
    expect(has('Excluded', 3, 'no cash on delivery'), dump(a)).toBe(true);
    expect(has('Unclear', 'other', 'Around 30 products'), dump(a)).toBe(true);
    expect(has('Unclear', 'other', 'SEO friendly'), dump(a)).toBe(true);
    // "Launch before Diwali" names no date: the deadline is asked about, never confirmed
    expect(a.decisions[3].status).toBe('mentioned');
    expect(a.questions.some((q) => q.decision === 4)).toBe(true);
  });

  it('AI output seen on the live site: vague Confirmed points become one Unclear point each', () => {
    const { analysis: a } = analyzeWithAi(TEXT, [
      ai('Confirmed', 1, 'Need an online store for my handmade candles.', 'ai1'),
      ai('Confirmed', 3, 'Customers should pay by UPI and cards', 'ai2'),
      ai('Excluded', 3, 'no cash on delivery.', 'ai3'),
      ai('Confirmed', 3, 'Around 30 products to start.', 'ai4'),
      ai('Confirmed', 6, 'My sister will handle product photos.', 'ai5'),
      ai('Unclear', 4, 'Launch before Diwali.', 'ai6'),
      ai('Confirmed', 7, 'Should be mobile friendly and SEO friendly.', 'ai7'),
    ]);
    checkInvariants(a);
    const around = a.points.filter((p) => /Around 30 products/.test(p.quote));
    expect(around.map((p) => [p.label, p.quote]), dump(a)).toEqual([['Unclear', 'Around 30 products to start.']]);
    expect(around[0].question).toBe('You said "Around 30 products". What is the exact number, or a firm maximum?');
    const seo = a.points.filter((p) => /SEO friendly/.test(p.quote));
    expect(seo.map((p) => [p.label, p.quote]), dump(a)).toEqual([['Unclear', 'Should be mobile friendly and SEO friendly.']]);
    expect(seo[0].question).toMatch(/What does "SEO friendly" mean for you/);
    // asked at most once (it may rank below the top five)
    expect(a.questions.filter((q) => /SEO/.test(q.text)).length).toBeLessThanOrEqual(1);
  });

  it('AI files the content sentence under support and the payment sentence under hosting: moved or dropped', () => {
    const { analysis: a, dropped } = analyzeWithAi(TEXT, [
      ai('Confirmed', 12, 'My sister will handle product photos.', 'ai1'),
      ai('Confirmed', 11, 'Customers should pay by UPI and cards', 'ai2'),
      ai('Confirmed', 10, 'Need an online store for my handmade candles.', 'ai3'),
    ]);
    checkInvariants(a);
    // support -> content (6), hosting -> features (3); the project sentence has no keywords for 2-12: dropped
    expect(a.points.some((p) => p.source === 'ai' && p.decision === 6 && /sister/.test(p.quote)), dump(a)).toBe(true);
    expect(a.points.some((p) => p.source === 'ai' && p.decision === 3 && /UPI/.test(p.quote)), dump(a)).toBe(true);
    expect(dropped.map((p) => p.quote)).toEqual(['Need an online store for my handmade candles.']);
    expect(a.decisions[9].status).toBe('missing');
    expect(a.decisions[10].status).toBe('missing');
  });
});

describe('placeAiPoint (decisions 8-12 need their own keywords)', () => {
  it.each([
    [8, 'Dr. Rao approves the final design.', 8],
    [9, 'Two rounds of revisions.', 9],
    [11, 'We already own the domain cafirm.in.', 11],
    [12, 'We need monthly maintenance after launch.', 12],
    [12, 'My sister will handle product photos.', 6],
    [10, 'Go live by 1 Feb.', 4],
  ])('decision %i, "%s" -> %s', (d, q, want) => expect(placeAiPoint(ai('Confirmed', d, q))?.decision).toBe(want));

  it('drops a point that matches no decision, or more than one', () => {
    expect(placeAiPoint(ai('Confirmed', 12, 'My sister will help.'))).toBeNull();
    expect(placeAiPoint(ai('Confirmed', 8, 'Pay by card, photos by Friday.'))).toBeNull();
  });

  it('leaves decisions 1-7 and "other" alone', () => {
    expect(placeAiPoint(ai('Confirmed', 6, 'Anything at all'))?.decision).toBe(6);
    expect(placeAiPoint(ai('Unclear', 'other', 'Anything at all'))?.decision).toBe('other');
  });
});

describe('oneDecisionPerQuote', () => {
  const rule = (label: Label, decision: number, quote: string): Point => ({ ...ai(label, decision, quote), source: 'rule' });

  it('keeps a quote under the decisions whose keywords it contains', () => {
    const out = oneDecisionPerQuote([rule('Confirmed', 12, 'My sister will handle product photos'), ai('Confirmed', 6, 'My sister will handle product photos.')]);
    expect(out.map((p) => p.decision)).toEqual([6]);
  });

  it('keeps two decisions when the quote has keywords for both', () => {
    const q = 'Budget is ₹35,000 including hosting';
    expect(oneDecisionPerQuote([ai('Confirmed', 5, q), ai('Confirmed', 11, q)]).map((p) => p.decision)).toEqual([5, 11]);
  });

  it('drops a Confirmed point when the same quote is Unclear, but keeps a side warning pair', () => {
    expect(oneDecisionPerQuote([ai('Confirmed', 3, 'Around 30 products'), rule('Unclear', 3, 'Around 30 products')]).map((p) => p.label)).toEqual(['Unclear']);
    const warn = { ...rule('Unclear', 4, 'by this Saturday'), warning: true };
    expect(oneDecisionPerQuote([rule('Confirmed', 4, 'by this Saturday'), warn])).toHaveLength(2);
  });
});

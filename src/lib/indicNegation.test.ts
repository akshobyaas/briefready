/**
 * Hindi / Kannada negation and the final "Excluded always wins" rule.
 * Live bug: in the coaching request, "Login" was Confirmed by the rules while the AI marked
 * "Login wala kuch nahi chahiye" as Excluded.
 */
import { describe, expect, it } from 'vitest';
import { analyzeRulesOnly, analyzeWithAi, excludedWins } from './analyze';
import { isNegationWord, negationAfter } from './negation';
import { NEW_REQUESTS } from './newRequests';
import type { Analysis, Label, Point } from './types';

const TEXT = NEW_REQUESTS.coaching;
const pt = (label: Label, decision: number | 'other', quote: string, source: Point['source'] = 'ai'): Point => ({
  id: '', label, decision, statement: quote, quote, source, ...(label === 'Unclear' ? { reason: 'r', question: 'q?' } : {}),
});
const dump = (a: Analysis) => a.points.map((p) => `${p.source} ${p.label} d${p.decision} "${p.quote}"`).join('\n');
const has = (a: Analysis, label: Label, d: number | 'other', q: RegExp) => a.points.some((p) => p.label === label && p.decision === d && q.test(p.quote));
const noConfirmedLogin = (a: Analysis) =>
  expect(a.points.some((p) => p.label === 'Confirmed' && /log\s?in|account/i.test(p.quote)), dump(a)).toBe(false);

describe('negation after the thing (Hindi, Marathi, Kannada)', () => {
  it.each([
    [' wala kuch nahi chahiye.', ' wala kuch nahi chahiye'],
    [' nahi chahiye', ' nahi chahiye'],
    [' na chahiye', ' na chahiye'],
    [' mat rakhna', ' mat rakhna'],
    [' nako', ' nako'],
    [' beda', ' beda'],
    [' bedi ri', ' bedi ri'],
    [' option illa', ' option illa'],
    [' beku illa', ' beku illa'],
  ])('"%s" is a negation', (after, phrase) => expect(negationAfter(after)).toBe(phrase.length));

  it.each([' na', ' mat and blocks', ' option chahiye', ' ka option hona chahiye'])('"%s" is not', (after) => expect(negationAfter(after)).toBeNull());

  it('negation words, but not "na", "nai" or "mat" on their own', () => {
    for (const w of ['nahi', 'nahin', 'nako', 'beda', 'bedi', 'illa']) expect(isNegationWord(w), w).toBe(true);
    for (const w of ['na', 'nai', 'mat']) expect(isNegationWord(w), w).toBe(false);
  });
});

describe('coaching centre request (Hinglish)', () => {
  it('rules only: login is Excluded, never Confirmed', () => {
    const a = analyzeRulesOnly(TEXT);
    noConfirmedLogin(a);
    expect(has(a, 'Excluded', 3, /^Login wala kuch nahi chahiye$/), dump(a)).toBe(true);
    expect(has(a, 'Confirmed', 1, /website/), dump(a)).toBe(true);
    expect(has(a, 'Confirmed', 2, /contact/), dump(a)).toBe(true);
    expect(has(a, 'Confirmed', 11, /coachingpro\.in/), dump(a)).toBe(true);
    expect(has(a, 'Confirmed', 9, /2 revisions/), dump(a)).toBe(true);
    expect(has(a, 'Confirmed', 8, /Final approval mera hoga/), dump(a)).toBe(true);
    expect(has(a, 'Confirmed', 5, /budget 20k/), dump(a)).toBe(true);
    expect(has(a, 'Unclear', 4, /Jaldi chahiye/), dump(a)).toBe(true);
  });

  it('with the AI output seen live: one Excluded login, no Confirmed login', () => {
    const { analysis: a } = analyzeWithAi(TEXT, [
      pt('Confirmed', 1, 'Bhai, mere coaching centre ke liye website chahiye.'),
      pt('Confirmed', 2, 'Courses, fees aur contact page.'),
      pt('Confirmed', 11, 'Domain already hai coachingpro.in.'),
      pt('Confirmed', 9, '2 revisions chalega.'),
      pt('Confirmed', 8, 'Final approval mera hoga.'),
      pt('Unclear', 4, 'Jaldi chahiye,'),
      pt('Confirmed', 5, 'budget 20k max.'),
      pt('Excluded', 3, 'Login wala kuch nahi chahiye.'),
    ]);
    noConfirmedLogin(a);
    expect(a.points.filter((p) => p.label === 'Excluded').length).toBeGreaterThanOrEqual(1);
    expect(a.decisions[2].status).toBe('settled');
  });

  it('even if the AI wrongly confirms login, Excluded wins', () => {
    const { analysis: a } = analyzeWithAi(TEXT, [pt('Confirmed', 3, 'Login'), pt('Excluded', 3, 'Login wala kuch nahi chahiye.')]);
    noConfirmedLogin(a);
  });
});

describe('Kannada', () => {
  it('"login beda": login Excluded', () => {
    const a = analyzeRulesOnly('Namma shop ge website beku. Login beda.');
    noConfirmedLogin(a);
    expect(has(a, 'Excluded', 3, /^Login beda$/), dump(a)).toBe(true);
  });

  it('"payment option illa": payments Excluded, WhatsApp button still Confirmed', () => {
    const a = analyzeRulesOnly('Namma shop ge website beku, payment option illa, WhatsApp button irli.');
    expect(has(a, 'Excluded', 3, /^payment option illa$/), dump(a)).toBe(true);
    expect(a.points.some((p) => p.label === 'Confirmed' && /payment/i.test(p.quote)), dump(a)).toBe(false);
    expect(has(a, 'Confirmed', 3, /WhatsApp button/), dump(a)).toBe(true);
  });

  it('with AI: a rule or AI Confirmed payment is removed by the Excluded one', () => {
    const text = 'Namma shop ge website beku, payment option illa.';
    const { analysis: a } = analyzeWithAi(text, [pt('Confirmed', 3, 'payment option'), pt('Excluded', 3, 'payment option illa')]);
    expect(a.points.some((p) => p.label === 'Confirmed' && /payment/i.test(p.quote)), dump(a)).toBe(false);
  });
});

describe('excludedWins (final safety rule)', () => {
  const text = 'Website for my shop. Login wala kuch nahi chahiye. Customers can log in later maybe.';

  it('removes a Confirmed point inside an Excluded quote: the live bug', () => {
    const out = excludedWins([pt('Confirmed', 3, 'Login', 'rule'), pt('Excluded', 3, 'Login wala kuch nahi chahiye.')], text);
    expect(out.map((p) => p.label)).toEqual(['Excluded']);
  });

  it('removes a Confirmed feature that names the same feature elsewhere', () => {
    const t = 'No login needed. Members can log in to see fees.';
    const out = excludedWins([pt('Excluded', 3, 'No login needed'), pt('Confirmed', 3, 'Members can log in to see fees')], t);
    expect(out.map((p) => p.label)).toEqual(['Excluded']);
  });

  it('keeps other Confirmed points, and project points that only share a word', () => {
    const t = 'Online store for my bakery. No online payments. WhatsApp button.';
    const out = excludedWins(
      [pt('Confirmed', 1, 'Online store for my bakery'), pt('Excluded', 3, 'No online payments'), pt('Confirmed', 3, 'WhatsApp button')],
      t,
    );
    expect(out.map((p) => p.quote)).toEqual(['Online store for my bakery', 'No online payments', 'WhatsApp button']);
  });
});

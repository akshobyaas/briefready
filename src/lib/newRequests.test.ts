/**
 * Eight extra requests (see newRequests.ts), run in rules-only mode, with the expected results.
 */
import { describe, expect, it } from 'vitest';
import { analyzeRulesOnly, analyzeWithAi } from './analyze';
import { maskContacts } from './mask';
import { NEW_REQUESTS } from './newRequests';
import { quoteAppearsIn } from './normalize';
import type { Analysis, Label } from './types';

const run = (k: keyof typeof NEW_REQUESTS) => analyzeRulesOnly(NEW_REQUESTS[k]);
const dump = (a: Analysis) => a.points.map((p) => `${p.label} d${p.decision} "${p.quote}"`).join('\n');
const has = (a: Analysis, label: Label, quote: RegExp, decision?: number | 'other') =>
  a.points.some((p) => p.label === label && (quote.test(p.quote) || quote.test(p.statement)) && (decision === undefined || p.decision === decision));
function expectHas(a: Analysis, label: Label, quote: RegExp, decision?: number | 'other') {
  expect(has(a, label, quote, decision), `${label} ${quote} in:\n${dump(a)}`).toBe(true);
}
const status = (a: Analysis, id: number) => a.decisions[id - 1].status;
const question = (a: Analysis, decision: number) => a.questions.find((q) => q.decision === decision)?.text;

describe('new test requests, rules-only', () => {
  it('every request: exact quotes, a question for every Unclear point, one question per decision, at most 5, blockers first', () => {
    for (const [k, text] of Object.entries(NEW_REQUESTS)) {
      const a = analyzeRulesOnly(text);
      for (const p of a.points) {
        expect(quoteAppearsIn(text, p.quote), `${k}: "${p.quote}"`).toBe(true);
        if (p.label === 'Unclear') expect(p.question, `${k}: question for "${p.quote}"`).toBeTruthy();
      }
      const ds = a.questions.map((q) => String(q.decision));
      expect(new Set(ds).size, k).toBe(ds.length);
      expect(a.questions.length, k).toBeLessThanOrEqual(5);
      const firstNonBlocker = a.questions.findIndex((q) => !q.blocker);
      if (firstNonBlocker >= 0) expect(a.questions.slice(firstNonBlocker).some((q) => q.blocker), k).toBe(false);
      // never ask about the currency
      expect(a.questions.some((q) => /currenc|usd|dollar/i.test(q.text)), k).toBe(false);
    }
  });

  it('gym app: "small gym" is not vague; fees and class timings are features, not support; flexible range is Unclear', () => {
    const a = run('gym');
    expectHas(a, 'Confirmed', /mobile app/i, 1);
    expectHas(a, 'Confirmed', /class timings/i, 3);
    expectHas(a, 'Confirmed', /pay monthly fees/i, 3);
    expectHas(a, 'Confirmed', /end of March/i, 4);
    expectHas(a, 'Unclear', /40-50k, flexible/, 5);
    expect(a.points.some((p) => /small/i.test(p.quote) && p.label === 'Unclear')).toBe(false);
    expect(status(a, 12)).toBe('missing'); // "monthly fees" is not support after launch
    expect(question(a, 5)).toBe('Is ₹40,000–50,000 a firm limit, or can it go higher?');
  });

  it('restaurant redesign: whole-clause quotes, logo question, "final design" is not "done"', () => {
    const a = run('restaurant');
    expectHas(a, 'Confirmed', /^redesign our existing restaurant website$/, 1);
    expectHas(a, 'Confirmed', /^Add online table booking$/, 3);
    expectHas(a, 'Confirmed', /menu/i, 2);
    expectHas(a, 'Confirmed', /owner will approve the final design/i, 8);
    expect(status(a, 6)).toBe('mentioned');
    expect(question(a, 6)).toBe('Who will design the logo, and is it part of this project?');
    expect(status(a, 10)).toBe('missing');
    expect(status(a, 7)).toBe('missing');
    // nothing about the logo is confirmed or invented
    expect(a.points.some((p) => /logo/i.test(p.quote))).toBe(false);
  });

  it('portfolio site: purpose, gallery, contact form, budget and content confirmed; the content date is not the deadline', () => {
    const a = run('portfolio');
    expectHas(a, 'Confirmed', /portfolio site to show my best work/i, 1);
    expectHas(a, 'Confirmed', /gallery/i, 2);
    expectHas(a, 'Confirmed', /contact form/i, 3);
    expectHas(a, 'Confirmed', /₹15,000/, 5);
    expectHas(a, 'Confirmed', /I will send all photos by 5 Jan/, 6);
    expect(a.points.some((p) => p.decision === 4)).toBe(false);
    expect(question(a, 4)).toBeTruthy();
  });

  it('school event page: annual day is an event date, go-live Unclear; approval is not content', () => {
    const a = run('school');
    expectHas(a, 'Confirmed', /single page/i, 1);
    expectHas(a, 'Unclear', /annual day is on 20 Feb/i, 4);
    expect(a.points.filter((p) => p.decision === 4)).toHaveLength(1);
    expect(question(a, 4)).toMatch(/annual day is on 20 Feb.*go live/i);
    expectHas(a, 'Confirmed', /registration form/i, 3);
    expectHas(a, 'Confirmed', /principal will give final approval/i, 8);
    expect(a.points.some((p) => p.decision === 6)).toBe(false);
  });

  it('Hinglish: website, booking and budget confirmed in English words only; "jaldi chahiye" Unclear', () => {
    const a = run('hinglish');
    expectHas(a, 'Confirmed', /^website$/i, 1);
    expectHas(a, 'Confirmed', /^Booking$/i, 3);
    expectHas(a, 'Confirmed', /Budget 20k/, 5);
    expectHas(a, 'Unclear', /jaldi chahiye/, 4);
    expect(a.points.some((p) => p.label === 'Confirmed' && /mujhe|chahiye|liye|hona|hai\b/i.test(p.quote))).toBe(false);
  });

  it('phone number: never read as a date or budget, and masked before any AI call', () => {
    const text = NEW_REQUESTS.phone;
    const a = run('phone');
    expectHas(a, 'Confirmed', /website for my plumbing business/i, 1);
    expectHas(a, 'Confirmed', /3 pages/, 2);
    expectHas(a, 'Confirmed', /Home, Services, Contact/, 2);
    expectHas(a, 'Confirmed', /WhatsApp me/, 3);
    expect(a.points.filter((p) => p.decision === 5).map((p) => p.quote)).toEqual(['Budget ₹12,000']);
    expect(status(a, 4)).toBe('missing');
    const masked = maskContacts(text);
    expect(masked.text).not.toMatch(/98450|12345/);
  });

  it('long detailed request: 11 of 12 settled, ready to quote, only "done" is asked', () => {
    const a = run('long');
    expect(a.ready).toBe(true);
    expect(a.settledCount).toBe(11);
    expect(status(a, 10)).toBe('missing');
    expect(a.questions.map((q) => q.decision)).toEqual([10]);
    expectHas(a, 'Confirmed', /cafirm\.in/, 11);
    expectHas(a, 'Confirmed', /navy and white/, 7);
    expectHas(a, 'Confirmed', /Two rounds of revisions/, 9);
    expectHas(a, 'Confirmed', /monthly maintenance/, 12);
    expectHas(a, 'Confirmed', /₹35,000/, 5);
    expectHas(a, 'Confirmed', /Go live by 1 Feb/, 4);
    expectHas(a, 'Confirmed', /approves the final design/, 8);
  });

  it('"same as our old site": Unclear with a question about what should match, not the big-app question', () => {
    const a = run('oldSite');
    expectHas(a, 'Unclear', /^same as our old site$/, 1);
    expect(question(a, 1)).toMatch(/What exactly should match: the pages, the design, the features/);
    expectHas(a, 'Confirmed', /online payments/i, 3);
    expectHas(a, 'Confirmed', /4 pages/, 2);
    expectHas(a, 'Confirmed', /30k/, 5);
  });
});

describe('new test requests with typical AI output', () => {
  const ai = (label: Label, decision: number | 'other', quote: string) =>
    ({ id: '', label, decision, statement: quote, quote, source: 'ai' as const, ...(label === 'Unclear' ? { reason: 'r', question: 'q?' } : {}) });

  it('school: the event date stays the open go-live question when the AI confirms the same sentence', () => {
    const { analysis } = analyzeWithAi(NEW_REQUESTS.school, [
      ai('Confirmed', 4, 'Our school annual day is on 20 Feb.'),
      ai('Confirmed', 2, 'We need a single page with event details, a schedule and a registration form for parents.'),
      ai('Confirmed', 8, 'The principal will give final approval.'),
    ]);
    expect(has(analysis, 'Confirmed', /20 Feb/, 4)).toBe(false);
    expect(has(analysis, 'Unclear', /20 Feb/, 4)).toBe(true);
    // the AI's own Confirmed deadline is not used: the event date is not the go-live date
    expect(analysis.points.some((p) => p.source === 'ai' && p.decision === 4)).toBe(false);
  });

  it('restaurant: "We don\'t have a logo yet" is not Excluded; the logo question is asked', () => {
    const { analysis, dropped } = analyzeWithAi(NEW_REQUESTS.restaurant, [
      ai('Confirmed', 1, 'We want to redesign our existing restaurant website.'),
      ai('Excluded', 'other', "We don't have a logo yet."),
    ]);
    expect(analysis.points.some((p) => p.label === 'Excluded')).toBe(false);
    expect(dropped.map((p) => p.quote)).toEqual(["We don't have a logo yet."]);
    expect(question(analysis, 6)).toBe('Who will design the logo, and is it part of this project?');
  });

  it('gym: the AI flexible-budget point asks the ₹ question', () => {
    const { analysis } = analyzeWithAi(NEW_REQUESTS.gym, [ai('Unclear', 5, 'Budget 40-50k, flexible.')]);
    expect(question(analysis, 5)).toBe('Is ₹40,000–50,000 a firm limit, or can it go higher?');
  });
});

/** Bugs found by the code review of the fresh-request fixes, each with the input that showed it. */
import { describe, expect, it } from 'vitest';
import { analyzeRulesOnly, analyzeWithAi } from './analyze';
import { isCovered, mentionedQuestion } from './checklist';
import type { Point } from './types';
import { findVagueMatches } from './vagueWords';

const pts = (t: string) => analyzeRulesOnly(t).points;
const dump = (t: string) => pts(t).map((p) => `${p.label} d${p.decision} "${p.quote}"`).join('\n');

describe('comparison quotes stay inside their sentence and line', () => {
  it('"Same as theirs. Simple site..." keeps both vague words', () => {
    const t = 'Same as theirs. Simple site with online booking.';
    expect(findVagueMatches(t).map((m) => m.quote)).toEqual(['Same as theirs', 'Simple']);
    expect(pts(t).filter((p) => p.label === 'Unclear').map((p) => p.quote), dump(t)).toEqual(['Same as theirs', 'Simple']);
  });

  it('a chat line ending in "similar to Zomato" is flagged, not joined to the next line', () => {
    const t = 'Make it similar to Zomato\nOnline store for my bakery';
    expect(findVagueMatches(t).map((m) => m.quote)).toEqual(['similar to Zomato']);
  });
});

describe('budget hedges', () => {
  it.each(['Budget is ₹20,000, about 4 pages.', 'Budget 25k, about us page needed.', 'Budget 30k, approx 10 products.'])(
    '"%s": "about"/"approx" before something else does not soften the budget',
    (t) => expect(pts(t).filter((p) => p.decision === 5).map((p) => p.label), dump(t)).toEqual(['Confirmed']),
  );

  it.each([
    ['Budget is 15k or more.', 'Budget is 15k or more'],
    ['Budget 30k max, can stretch a bit.', 'Budget 30k max, can stretch'],
    ['Minimum 20k budget.', 'Minimum 20k'],
    ['Budget 20k+ for this.', 'Budget 20k+'],
    ['Budget 30k, approx.', 'Budget 30k, approx'],
  ])('"%s" is Unclear and quotes "%s"', (t, quote) => {
    const budget = pts(t).filter((p) => p.decision === 5);
    expect(budget.map((p) => [p.label, p.quote]), dump(t)).toEqual([['Unclear', quote]]);
  });

  it('asks which of two different figures is final (Round 3: never both Confirmed)', () => {
    const text = 'Need a website. Budget 40-50k but my partner says 30k max.';
    const ai: Point = {
      id: '', label: 'Unclear', decision: 5, statement: 'Two budgets', quote: 'Budget 40-50k but my partner says 30k max', source: 'ai',
      reason: 'Two figures.', question: 'Which budget is right: ₹40,000–50,000 or ₹30,000?',
    };
    const { analysis } = analyzeWithAi(text, [ai]);
    expect(analysis.questions.find((q) => q.decision === 5)?.text).toBe('Which is final: ₹40,000–50,000 or ₹30,000?');
  });
});

describe('questions and either/or are not requirements', () => {
  it('"Do I need a website or is Instagram enough?" confirms nothing', () => {
    const t = 'Do I need a website or is Instagram enough?';
    expect(pts(t).some((p) => p.label === 'Confirmed'), dump(t)).toBe(false);
    expect(analyzeRulesOnly(t).decisions[0].status).toBe('unclear');
  });

  it('"Is online booking possible?" makes booking Unclear', () => {
    const t = 'Website for my salon. Is online booking possible?';
    const booking = pts(t).filter((p) => p.decision === 3);
    expect(booking.map((p) => p.label), dump(t)).toEqual(['Unclear']);
    expect(booking[0].question).toMatch(/Is online booking possible\?" Should this be part of the project/);
    expect(pts(t).some((p) => p.label === 'Confirmed' && p.decision === 1)).toBe(true);
  });

  it('a polite request phrased as a question still counts', () => {
    const t = 'Can you make a website for my bakery?';
    expect(pts(t).some((p) => p.label === 'Confirmed' && p.decision === 1 && /website for my bakery/.test(p.quote)), dump(t)).toBe(true);
  });

  it('"a website or an app" is Unclear with a which-one question', () => {
    const t = 'Need a website or an app for my shop.';
    const project = pts(t).filter((p) => p.decision === 1);
    expect(project.map((p) => [p.label, p.quote]), dump(t)).toEqual([['Unclear', 'website or an app']]);
    expect(project[0].question).toBe('Which do you need: website or app? Or both?');
  });

  it('"call me or WhatsApp me" keeps the short quote', () => {
    const t = 'Need a website for my plumbing business. Customers should call me or WhatsApp me.';
    expect(pts(t).filter((p) => p.decision === 3).map((p) => p.quote), dump(t)).toEqual(['WhatsApp me']);
  });
});

describe('keywords', () => {
  it('"mobile application" is a stated project', () => {
    const t = 'Need a mobile application for my gym.';
    expect(pts(t).some((p) => p.label === 'Confirmed' && p.decision === 1 && /mobile application for my gym/.test(p.quote)), dump(t)).toBe(true);
    expect(isCovered(1, 'We want an application for bookings.')).toBe(true);
    expect(isCovered(1, 'Fill the application form.')).toBe(false);
  });

  it.each(['Our staff members will send photos.', 'Please register the domain.', 'Can we schedule a call?'])('"%s" does not mention features', (t) =>
    expect(isCovered(3, t)).toBe(false),
  );

  it('"small business website" is not vague; "small website" is', () => {
    expect(findVagueMatches('We need a small business website.')).toEqual([]);
    expect(findVagueMatches('We need a small website.').map((m) => m.quote)).toEqual(['small']);
  });

  it('asks who designs the logo only when the client has none', () => {
    expect(mentionedQuestion(6, 'Use our existing logo.')).toBe('Will you send the text and photos, or should I write and source them? By when?');
    expect(mentionedQuestion(6, "We don't have a logo yet.")).toBe('Who will design the logo, and is it part of this project?');
    expect(mentionedQuestion(6, 'We need a new logo too.')).toBe('Who will design the logo, and is it part of this project?');
  });
});

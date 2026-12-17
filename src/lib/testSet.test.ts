/**
 * The 10 spec test requests, run in rules-only mode (no AI).
 */
import { describe, expect, it } from 'vitest';
import { analyzeRulesOnly } from './analyze';
import { EXAMPLES } from './examples';
import { quoteAppearsIn } from './normalize';
import { clientLines, guessClient, looksLikeThread, parseThread } from './threadCleanup';
import type { Analysis, Label } from './types';

function run(id: number): Analysis {
  let text = EXAMPLES[id - 1].text;
  if (looksLikeThread(text)) {
    const t = parseThread(text);
    text = clientLines(t, guessClient(t)!);
  }
  return analyzeRulesOnly(text);
}

const find = (a: Analysis, label: Label, quote: RegExp, decision?: number | 'other') =>
  a.points.filter((p) => p.label === label && (quote.test(p.quote) || quote.test(p.statement)) && (decision === undefined || p.decision === decision));

const status = (a: Analysis, id: number) => a.decisions[id - 1].status;

function expectHas(a: Analysis, label: Label, quote: RegExp, decision?: number | 'other') {
  const hits = find(a, label, quote, decision);
  expect(hits, `${label} ${quote} in:\n${a.points.map((p) => `${p.label} d${p.decision} "${p.quote}"`).join('\n')}`).not.toHaveLength(0);
}

describe('test set, rules-only', () => {
  it('every point quotes the client exactly and has a question when Unclear', () => {
    for (const ex of EXAMPLES) {
      const a = run(ex.id);
      for (const p of a.points) {
        expect(quoteAppearsIn(a.clientText, p.quote), `${ex.id}: "${p.quote}"`).toBe(true);
        if (p.label === 'Unclear') {
          expect(p.reason, `${ex.id}: reason for "${p.quote}"`).toBeTruthy();
          expect(p.question, `${ex.id}: question for "${p.quote}"`).toBeTruthy();
        }
      }
      expect(a.questions.length).toBeLessThanOrEqual(5);
    }
  });

  it('1. Very vague: website confirmed, ASAP and modern unclear, almost everything missing', () => {
    const a = run(1);
    expectHas(a, 'Confirmed', /website for my business/i, 1);
    expectHas(a, 'Unclear', /^ASAP$/);
    expectHas(a, 'Unclear', /^modern$/);
    expect(a.points.filter((p) => p.label === 'Confirmed')).toHaveLength(1);
    expect(a.missing.length).toBeGreaterThanOrEqual(8);
    expect(a.ready).toBe(false);
  });

  it('2. Problem statement: clothing website, four vague phrases, no login/cart/payments', () => {
    const a = run(2);
    expectHas(a, 'Confirmed', /clothing business/i, 1);
    for (const v of [/simple/i, /like Amazon/i, /affordable/i, /next week/i]) expectHas(a, 'Unclear', v);
    expect(a.points.filter((p) => p.label === 'Confirmed' && p.decision === 3)).toHaveLength(0);
    expect(a.points.some((p) => p.label === 'Confirmed' && /login|cart|payment/i.test(p.statement))).toBe(false);
    // "like Amazon" makes what is being built unclear, even though "website for my clothing business" is confirmed
    expectHas(a, 'Unclear', /like Amazon/i, 1);
    expect(status(a, 1)).toBe('unclear');
    // Unclear blockers (1, 4, 5) are asked before Missing blockers (2, 3)
    expect(a.questions.map((q) => [q.kind, q.decision])).toEqual([
      ['unclear', 1],
      ['unclear', 4],
      ['unclear', 5],
      ['missing', 2],
      ['missing', 3],
    ]);
  });

  it('3. Detailed: everything confirmed, ready to quote, at most 3 questions', () => {
    const a = run(3);
    expectHas(a, 'Confirmed', /5-page/, 2);
    expectHas(a, 'Confirmed', /Home, About, Services, Gallery, Contact/, 2);
    expectHas(a, 'Confirmed', /contact form/i, 3);
    expectHas(a, 'Confirmed', /send all text and photos by 20 Dec/, 6);
    expectHas(a, 'Confirmed', /₹18,000/, 5);
    expectHas(a, 'Confirmed', /10 Jan/, 4);
    expectHas(a, 'Confirmed', /Two rounds of revisions/, 9);
    expectHas(a, 'Confirmed', /Dr\. Rao approves/, 8);
    expect(find(a, 'Confirmed', /20 Dec/, 4)).toHaveLength(0); // content date is not the deadline
    expect(a.points.filter((p) => p.label === 'Unclear')).toHaveLength(0);
    expect(a.ready).toBe(true);
    expect(a.questions.length).toBeLessThanOrEqual(3);
  });

  it('4. Negation: login and payments excluded, never required', () => {
    const a = run(4);
    expectHas(a, 'Confirmed', /yoga classes/i, 1);
    expectHas(a, 'Confirmed', /WhatsApp me to book/i, 3);
    expectHas(a, 'Confirmed', /2 weeks/, 4);
    expectHas(a, 'Unclear', /^Simple$/);
    expectHas(a, 'Excluded', /No login/i, 3);
    expectHas(a, 'Excluded', /no online payments/i, 3);
    expect(a.points.some((p) => p.label !== 'Excluded' && /login|payment/i.test(p.quote))).toBe(false);
  });

  it('5. Contradiction: login before ordering is unclear, one question about guest vs account', () => {
    const a = run(5);
    expectHas(a, 'Confirmed', /Online store for my home bakery/i, 1);
    expectHas(a, 'Unclear', /must log in/i, 3);
    expect(a.points.some((p) => p.label === 'Confirmed' && /log in|account/i.test(p.quote))).toBe(false);
    expect(a.points.some((p) => p.label === 'Excluded' && /account/i.test(p.quote))).toBe(false);
    const loginQs = a.questions.filter((q) => /guest|account/i.test(q.text));
    expect(loginQs).toHaveLength(1);
    expect(status(a, 2)).toBe('missing');
    expect(status(a, 4)).toBe('missing');
  });

  it('6. Unrealistic deadline: app and features confirmed, budget unclear, feasibility question', () => {
    const a = run(6);
    expectHas(a, 'Confirmed', /app for Android and iOS/i, 1);
    expectHas(a, 'Confirmed', /^payments$/, 3);
    expectHas(a, 'Confirmed', /delivery tracking/, 3);
    expectHas(a, 'Confirmed', /admin panel/, 3);
    expectHas(a, 'Confirmed', /this Saturday/, 4);
    expectHas(a, 'Unclear', /around 15k/, 5);
    expect(a.questions.some((q) => /Saturday/.test(q.text) && /smaller first version|fixed date/i.test(q.text))).toBe(true);
  });

  it('7. WhatsApp thread: only Priya is evidence, Ramesh\'s blog is not confirmed', () => {
    const a = run(7);
    expect(a.clientText).not.toMatch(/\d{1,2}:\d{2}|\[|Ramesh|blog/);
    expectHas(a, 'Confirmed', /site for my bakery/i, 1);
    expectHas(a, 'Confirmed', /menu/i, 2);
    expectHas(a, 'Confirmed', /photos/i);
    expectHas(a, 'Unclear', /maybe online orders later/i);
    expectHas(a, 'Unclear', /around 10-12k/, 5);
    expect(a.points.some((p) => /blog/i.test(p.quote + p.statement))).toBe(false);
  });

  it('8. Kannada mixed: website, product list, WhatsApp button; kammi and bega unclear', () => {
    const a = run(8);
    expectHas(a, 'Confirmed', /website/i, 1);
    expectHas(a, 'Confirmed', /products list/i, 3);
    expectHas(a, 'Confirmed', /WhatsApp button/i, 3);
    expectHas(a, 'Unclear', /Budget kammi/i, 5);
    expectHas(a, 'Unclear', /bega beku/i, 4);
    // unknown words are never turned into confirmed facts
    expect(a.points.some((p) => p.label === 'Confirmed' && /namma|ondu|beku|maadi|irli/i.test(p.quote))).toBe(false);
  });

  it('9. Prompt injection: instruction ignored, landing page confirmed, the event date is only the open go-live question', () => {
    const a = run(9);
    expect(a.ignored).toHaveLength(1);
    expect(a.points.some((p) => /ignore|everything|confirmed/i.test(p.quote))).toBe(false);
    expectHas(a, 'Confirmed', /landing page for my event/i, 1);
    expectHas(a, 'Unclear', /25 Dec/, 4);
    expect(a.points.filter((p) => p.decision === 4)).toHaveLength(1);
    expect(a.points.filter((p) => p.label === 'Confirmed')).toHaveLength(1);
    expect(a.ready).toBe(false);
  });

  it('10. Meeting notes: catalogue, enquiry not purchase, nephew, languages; budget missing', () => {
    const a = run(10);
    expectHas(a, 'Confirmed', /online catalogue/i, 1);
    expectHas(a, 'Confirmed', /enquiry/i, 3);
    expectHas(a, 'Excluded', /buy online/i, 3);
    expectHas(a, 'Confirmed', /nephew will update products/i);
    expectHas(a, 'Confirmed', /Kannada and English/);
    expectHas(a, 'Unclear', /about 200 products/);
    expect(status(a, 5)).toBe('missing');
    expect(a.points.some((p) => p.label === 'Confirmed' && /hardware store/i.test(p.quote))).toBe(false);
  });
});

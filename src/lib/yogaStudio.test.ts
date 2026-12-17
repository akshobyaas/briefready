/**
 * Fresh request found by testing the r3-fixes preview: a yoga studio with a budget range and a stated
 * maximum, booking and gallery features, one mentioned page and a "would be nice" wish.
 */
import { describe, expect, it } from 'vitest';
import { analyzeRulesOnly, analyzeWithAi } from './analyze';
import { buildBrief, snapshotQuestions } from './brief';
import { finishLines } from './finishLines';
import { NEW_REQUESTS } from './newRequests';
import { combine, toMessage } from './project';
import { analyzeReply } from './reply';
import { runRules, settlesPages } from './ruleEngine';
import { findVagueMatches } from './vagueWords';
import type { Analysis, Point } from './types';

const T = NEW_REQUESTS.yogaStudio;
const status = (a: Analysis, id: number) => a.decisions.find((d) => d.item.id === id)!.status;
const budget = (a: Analysis) => a.points.filter((p) => p.decision === 5);
const QUESTION = 'Should I quote within ₹20,000–25,000, with ₹30,000 as the absolute maximum?';

/** What the AI typically returned for this request on the preview. */
const ai = (partial: Partial<Point>[]): Point[] =>
  partial.map((p, i) => ({ id: `a${i + 1}`, label: 'Confirmed', decision: 'other', statement: p.quote ?? '', quote: '', source: 'ai', ...p }) as Point);
const AI_POINTS = ai([
  { decision: 1, quote: 'Need a website where people can see class timings and book a trial class', statement: 'Website for a yoga studio with class timings and trial class booking' },
  { decision: 2, quote: 'Should have a gallery of our studio', statement: 'Gallery of the studio' },
  { decision: 6, quote: 'my wife will send photos', statement: 'Client provides photos' },
  { label: 'Unclear', decision: 7, quote: 'Something modern and calm', statement: 'Modern and calm design', reason: 'Vague', question: 'What does modern mean?' },
  { label: 'Unclear', decision: 5, quote: 'Budget around 20-25k', statement: 'Budget about 20-25k', reason: 'Approximate', question: 'Can it go higher?' },
  { decision: 5, quote: 'can stretch to 30k if needed', statement: 'Budget up to 30k' },
  { decision: 4, quote: 'Want it live before 1st January', statement: 'Live before 1 January' },
  { label: 'Excluded', decision: 3, quote: 'No online payments for now', statement: 'No online payments' },
  { decision: 3, quote: 'WhatsApp button would be nice', statement: 'WhatsApp button' },
]);

describe('yoga studio request, rules-only', () => {
  const a = analyzeRulesOnly(T);

  it('1. budget range with a stated maximum is ONE Unclear point that asks with their own figures', () => {
    expect(budget(a)).toHaveLength(1);
    const [b] = budget(a);
    expect(b.label).toBe('Unclear');
    expect(b.quote).toBe('Budget around 20-25k, can stretch to 30k if needed');
    expect(b.question).toBe(QUESTION);
    expect(a.questions.find((q) => q.decision === 5)?.text).toBe(QUESTION);
    expect(a.questions.some((q) => /go higher/i.test(q.text))).toBe(false);
  });

  it('1. a firm range with a maximum is one Confirmed point', () => {
    const f = analyzeRulesOnly('Need a website for my salon. Budget 20-25k, can go up to 30k.');
    expect(budget(f)).toHaveLength(1);
    expect(budget(f)[0]).toMatchObject({ label: 'Confirmed', quote: 'Budget 20-25k, can go up to 30k' });
    expect(budget(f)[0].statement).toBe('Budget: ₹20,000–25,000, up to ₹30,000 at most');
  });

  it('1. two unrelated budgets are still a conflict, not a ceiling', () => {
    const t = analyzeRulesOnly('Need a website. Budget 15k. My partner says we can spend 25k.');
    expect(budget(t).every((p) => p.label === 'Unclear')).toBe(true);
  });

  it('2. booking and gallery are Confirmed features, with their finish lines', () => {
    const features = a.points.filter((p) => p.label === 'Confirmed' && p.decision === 3).map((p) => p.quote);
    expect(features).toEqual(expect.arrayContaining(['book a trial class', 'gallery of our studio', 'WhatsApp button']));
    const keys = finishLines(a.points).map((l) => l.key);
    expect(keys).toEqual(expect.arrayContaining(['booking', 'gallery', 'whatsapp']));
    expect(keys).not.toContain('payments');
  });

  it('2. other booking words', () => {
    for (const s of ['Customers should book appointments online.', 'Guests can reserve a table.', 'Need online booking.']) {
      const f = runRules(`Need a website for my cafe. ${s}`);
      expect(f.points.some((p) => p.label === 'Confirmed' && p.decision === 3), s).toBe(true);
    }
    expect(runRules('Need a website for my book store.').points.some((p) => p.decision === 3)).toBe(false);
  });

  it('3. one mentioned page leaves Pages "mentioned", and the pages question stays', () => {
    expect(status(a, 2)).toBe('mentioned');
    expect(a.questions.some((q) => q.decision === 2)).toBe(true);
    expect(a.ready).toBe(false);
    expect(settlesPages('gallery')).toBe(false);
    expect(settlesPages('contact page')).toBe(false);
    expect(settlesPages('5-page website')).toBe(true);
    expect(settlesPages('Home, About, Contact')).toBe(true);
    expect(settlesPages('2-3 pages')).toBe(false);
  });

  it('4. "would be nice" is a wish, not vague design; one design point', () => {
    expect(findVagueMatches('Also WhatsApp button would be nice.').length).toBe(0);
    expect(findVagueMatches('It should have a nice design.').map((v) => v.quote)).toEqual(['nice']);
    expect(findVagueMatches('Make sure it looks nice.').map((v) => v.quote)).toEqual(['nice']);
    expect(a.points.filter((p) => p.label === 'Unclear' && p.decision === 7)).toHaveLength(1);
    const two = analyzeRulesOnly('Need a modern website for my cafe. Budget 20k. The menu page must look nice.');
    expect(two.points.filter((p) => p.label === 'Unclear' && p.decision === 7)).toHaveLength(1);
  });
});

describe('yoga studio request, with AI points', () => {
  const { analysis: a } = analyzeWithAi(T, AI_POINTS);

  it('1. one budget point, never 30k Confirmed', () => {
    expect(budget(a)).toHaveLength(1);
    expect(budget(a)[0]).toMatchObject({ label: 'Unclear', question: QUESTION });
    expect(a.questions.some((q) => /go higher/i.test(q.text))).toBe(false);
  });

  it('2. booking and gallery land under Features even when the AI put them in Project or Pages', () => {
    const features = a.points.filter((p) => p.label === 'Confirmed' && p.decision === 3).map((p) => p.quote.toLowerCase());
    expect(features.some((q) => /book a trial class/.test(q))).toBe(true);
    expect(features.some((q) => /gallery/.test(q))).toBe(true);
    const brief = buildBrief(a);
    const f3 = brief.fields.find((f) => f.decision === 3)!.value;
    expect(f3).toMatch(/trial class/i);
    expect(f3).toMatch(/gallery/i);
  });

  it('3. an AI point about one page does not settle Pages', () => {
    expect(status(a, 2)).toBe('mentioned');
    expect(a.questions.some((q) => q.decision === 2)).toBe(true);
  });

  it('4. one design point', () => {
    expect(a.points.filter((p) => p.label === 'Unclear' && p.decision === 7)).toHaveLength(1);
  });
});

describe('yoga studio: client reply loop', () => {
  it('settles pages, budget and approval from "1. 4 pages... 2. 25k final 3. Me only"', () => {
    const first = analyzeRulesOnly(T);
    const brief = buildBrief(first);
    const sent = snapshotQuestions(brief);
    expect(sent.map((q) => q.decision).slice(0, 3)).toEqual([5, 2, 7]);
    const reply = '1. 4 pages: home, classes, gallery, contact. 2. 25k final. 3. Me only.';
    const ra = analyzeReply(reply, sent, null);
    const view = combine([toMessage(0, T, first), toMessage(1, reply, ra.analysis, { sent, numbered: ra.numbered })], {});
    const st = (id: number) => view.analysis.decisions.find((d) => d.item.id === id)!.status;
    // the answers are read for what they say: "4 pages" settles pages, "25k final" the budget
    expect(st(2)).toBe('settled');
    expect(st(5)).toBe('settled');
    expect(view.analysis.points.some((p) => p.label === 'Confirmed' && p.decision === 5 && p.quote === '25k')).toBe(true);
    // question 3 was the design question: "Me only" does not answer it, so design is not settled by it
    expect(ra.analysis.points.find((p) => p.quote === 'Me only')?.label).toBe('Unclear');
    expect(st(7)).toBe('unclear');
  });
});

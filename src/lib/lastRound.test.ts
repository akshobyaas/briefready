/** Last round before merging: event dates, project size, and the bugs found in the branch review. */
import { describe, expect, it, vi } from 'vitest';
import { analyzeRulesOnly, analyzeWithAi } from './analyze';
import { buildBrief, mergeBrief, NO_EDITS, snapshotQuestions, type Brief } from './brief';
import { analyzeWithGemini } from './gemini';
import { combine, toMessage } from './project';
import { analyzeReply, type SentQuestion } from './reply';
import { loadState, saveState, STORAGE_KEY } from './storage';
import type { Analysis, Point } from './types';

const DANCE =
  'Namaskara, I teach Bharatanatyam classes at home in Vijayanagar. Want a small website for my dance school with class schedule, fees and a form for parents to enquire. Photos from our last annual day performance should be there. Budget 10-12k. Admission starts on 1st Feb so need site before that. Please no online payment, parents pay in cash.';
const of = (a: Analysis, d: number | 'other') => a.points.filter((p) => p.decision === d);
const lines = (a: Analysis, d: number | 'other') => of(a, d).map((p) => `${p.label}: ${p.statement}`);
const field = (b: Brief, label: string) => b.fields.find((f) => f.label === label)!.value;
const ai = (partial: Partial<Point>[]): Point[] =>
  partial.map((p, i) => ({ id: `ai${i + 1}`, label: 'Confirmed', decision: 'other', statement: p.quote ?? '', quote: '', source: 'ai', ...p }) as Point);

describe('an event date alone is never the deadline', () => {
  it.each([
    'Admission starts on 1st Feb.',
    'Opening on 20 January.',
    'Admissions open from 1st Feb.',
    'Admission on 1st Feb.',
    'Grand opening: 20 January.',
    '1st Feb admission starts.',
    'New batch from 1st Feb.',
    'Opening by 20 January.',
    'On 20 Jan we open.',
    'Our shop launch is on 20 Jan.',
  ])('%s', (s) => {
    const a = analyzeRulesOnly(`Website for my school. ${s}`);
    expect(lines(a, 4)).toEqual([expect.stringMatching(/^Unclear: Go-live date not stated/)]);
    expect(field(buildBrief(a), 'Deadline')).toBe('');
    expect(a.questions.filter((q) => q.decision === 4)).toHaveLength(1);
  });
  it('stays out of the deadline when the site is needed "next week"', () => {
    const a = analyzeRulesOnly('Website for my cafe. Opening on 20 January, site needed next week.');
    expect(of(a, 4).every((p) => p.label === 'Unclear')).toBe(true);
  });
  it('a stated go-live date is still Confirmed', () => {
    expect(lines(analyzeRulesOnly('Website for my cafe. Launch on 20 January.'), 4)).toEqual(['Confirmed: Deadline: on 20 January']);
    expect(lines(analyzeRulesOnly('Website for my school with admission form by 1 March.'), 4)).toEqual(['Confirmed: Deadline: by 1 March']);
  });
  it('shows once when the AI reports the same event in its own ways', () => {
    const { analysis } = analyzeWithAi(
      DANCE,
      ai([
        { decision: 4, quote: 'Admission starts on 1st Feb', statement: 'Deadline is 1st Feb' },
        { decision: 4, quote: 'Admission starts on 1st Feb so need site before that' },
        { decision: 4, label: 'Unclear', quote: 'need site before that', reason: 'r', question: 'q?' },
        { decision: 'other', quote: 'Admission starts on 1st Feb' },
      ]),
    );
    expect(lines(analysis, 4)).toEqual([expect.stringMatching(/^Unclear: Go-live date not stated/)]);
    expect(lines(analysis, 'other').join()).not.toMatch(/Admission/);
  });
});

describe('small / basic / big website', () => {
  it.each(['small', 'basic', 'big'])('%s: only the pages question asks about size', (w) => {
    const a = analyzeRulesOnly(`Need a ${w} website for my shop.`);
    expect(a.points.some((p) => p.label === 'Unclear' && p.quote === w)).toBe(true);
    expect(a.questions.map((q) => q.text).join()).not.toMatch(/exact number/);
    expect(a.questions.filter((q) => q.decision === 2 && q.blocker)).toHaveLength(1);
  });
  it('other sizes are still asked about', () => {
    expect(analyzeRulesOnly('Website for my shop, about 200 products.').questions.map((q) => q.text).join()).toMatch(/about 200 products.*exact number/);
  });
  it('the dance school request', () => {
    const a = analyzeRulesOnly(DANCE);
    const asked = a.questions.map((q) => q.text).join('\n');
    expect(asked).toMatch(/how many pages/);
    expect(asked).not.toMatch(/exact number/);
    expect(lines(a, 4)).toHaveLength(1);
    expect(lines(a, 5)).toEqual(['Confirmed: Budget: 10-12k']);
    expect(lines(a, 3)).toContain('Excluded: No online payments');
  });
});

describe('refused features in a list or an answer', () => {
  const excluded = (t: string) => of(analyzeRulesOnly(t), 3).filter((p) => p.label === 'Excluded').map((p) => p.statement);
  const confirmed = (t: string) => of(analyzeRulesOnly(t), 3).filter((p) => p.label === 'Confirmed').map((p) => p.statement);
  it.each<[string, number, number]>([
    ['Website for my salon. No login, payments or chat.', 3, 0],
    ['Without blog, chat and login', 3, 0],
    ['I dont want any booking system or login', 2, 0],
    ['Login - no. Booking - yes.', 1, 1],
    ['blog yes, payments no', 1, 1],
    ['Payment: not needed, Blog: yes', 1, 1],
    ['Website. No payments, only contact form', 1, 1],
    ['Website. No blog, need payments and login', 1, 2],
    ['Website. No login, contact form, gallery.', 1, 2],
    ['Website without login, contact form and gallery needed.', 1, 2],
  ])('%s', (t, out, wanted) => {
    expect(excluded(t)).toHaveLength(out);
    expect(confirmed(t)).toHaveLength(wanted);
  });
  it('"no X and Y" that reads both ways is asked about', () => {
    expect(of(analyzeRulesOnly('Website. No online payment and booking through WhatsApp.'), 3).find((p) => /booking/i.test(p.statement))?.label).toBe('Unclear');
  });
});

describe('dates and amounts about something else', () => {
  it.each(['Please call me tomorrow.', 'We were founded on 12 March 1998.', 'Contact me on 10 Jan to discuss.', 'Delivery in 2 days for customers.', 'Reception is closed on 26 Jan.'])('not a deadline: %s', (s) => {
    expect(of(analyzeRulesOnly(`Website for my clinic. ${s}`), 4)).toEqual([]);
  });
  it.each(['Students pay 2000 rs per month.', 'I paid 25k for my old site.', 'Trips start from 5000 rs.', 'We will pay 5000 advance now.'])('not a budget: %s', (s) => {
    const a = analyzeRulesOnly(`Website for my clinic. ${s}`);
    expect(of(a, 5)).toEqual([]);
    expect(of(a, 1)).toHaveLength(1);
  });
  it('real ones still count', () => {
    const a = analyzeRulesOnly('Website with 50 products for 20k. Delivery in 2 weeks please.');
    expect(lines(a, 5)).toEqual(['Confirmed: Budget: 20k']);
    expect(lines(a, 4)).toEqual(['Confirmed: Deadline: in 2 weeks']);
  });
  it('"25,000 is my budget" is the budget', () => {
    expect(lines(analyzeRulesOnly('Website. 25,000 is my budget'), 5)).toEqual(['Confirmed: Budget: 25,000']);
    expect(lines(analyzeRulesOnly('Make it 25,000 budget'), 5)).toEqual(['Confirmed: Budget: 25,000']);
  });
  it('"not more than 5 pages" is a limit, not an exclusion', () => {
    const a = analyzeRulesOnly('Website for my salon, not more than 5 pages, no more than 2 revisions.');
    expect(lines(a, 2)).toEqual(['Confirmed: Up to 5 pages']);
    expect(lines(a, 9)).toEqual(['Confirmed: Up to 2 revisions']);
  });
});

describe('numbered answers that do not answer', () => {
  const ask = (decision: number): SentQuestion[] => [{ text: `Q${decision}?`, decision }, { text: 'Other?', decision: null }];
  const label = (decision: number, answer: string) => analyzeReply(`1. ${answer}\n2. ok`, ask(decision), null).analysis.points.find((p) => p.answer === 1 && p.decision === decision)?.label;
  it.each<[number, string]>([
    [4, 'Diwali'], [4, 'as early as possible'], [4, 'call me tomorrow'], [5, 'lets discuss on call'], [5, 'as per your quote'], [5, 'whatever you charge'], [5, '5000 advance'],
    [2, 'you decide'], [9, 'depends on you'], [6, 'you suggest'], [3, 'up to you'],
  ])('question %i: "%s" is not Confirmed', (d, t) => {
    expect(label(d, t)).not.toBe('Confirmed');
  });
  it.each<[number, string]>([[2, '5'], [5, '15000'], [4, '15th'], [9, 'two'], [5, 'under 10k']])('question %i: "%s" is Confirmed', (d, t) => {
    expect(label(d, t)).toBe('Confirmed');
  });
  it('a rewritten question no longer files its answer under the old decision', () => {
    const auto = buildBrief(analyzeRulesOnly('Need a website for my salon. Want booking.'));
    const edit = (text: string) => ({ ...auto, questions: auto.questions.map((q) => (q.decision === 2 ? { ...q, text } : q)) });
    const at = auto.questions.findIndex((q) => q.decision === 2);
    expect(snapshotQuestions(edit('Which area is your salon in?'), [], auto)[at].decision).toBeNull();
    expect(snapshotQuestions(edit('How many pages do you want?'), [], auto)[at].decision).toBe(2);
    expect(snapshotQuestions(auto, [], auto)[at].decision).toBe(2);
  });
});

describe('nothing the user did is lost', () => {
  it('a conflict pick stays when the AI answer arrives', () => {
    const request = 'Website for my clinic. Budget 15k. 5 pages.';
    const reply = 'Budget is 20k now. Make it 7 pages.';
    const m0 = toMessage(0, request, analyzeRulesOnly(request));
    const rules = [m0, toMessage(1, reply, analyzeReply(reply, [], null).analysis)];
    const choices = Object.fromEntries(combine(rules).openConflicts.map((c) => [c.id, 'new' as const]));
    expect(Object.keys(choices)).toHaveLength(2);
    const points = ai([{ decision: 5, quote: 'Budget is 20k now' }, { decision: 2, quote: 'Make it 7 pages', statement: '7 pages' }]);
    const view = combine([m0, toMessage(1, reply, analyzeReply(reply, [], points).analysis)], choices);
    expect(view.openConflicts).toEqual([]);
    expect(field(buildBrief(view.analysis), 'Budget')).toMatch(/20k/);
  });
  it('questions the user wrote stay when the AI answer changes the list', () => {
    const before = buildBrief(analyzeRulesOnly('Need a website for my salon. Want booking.'));
    const next: Brief = { ...before, questions: [...before.questions.slice(0, -1), { ...before.questions[0], id: 'q9', text: 'New AI question?', decision: 'other' }] };
    const mine: Brief = { ...before, questions: [{ ...before.questions[0], text: 'MY OWN QUESTION?' }, ...before.questions.slice(1, 3)] };
    const texts = mergeBrief(mine, before, next, NO_EDITS, true).questions.map((q) => q.text);
    expect(texts[0]).toBe('MY OWN QUESTION?');
    expect(texts).toContain('New AI question?');
    expect(texts).not.toContain(before.questions[0].text);
    expect(texts).not.toContain(before.questions[3].text); // deleted by the user
    // a new client reply still replaces the list with the follow-up
    expect(mergeBrief(mine, before, next, NO_EDITS).questions).toEqual(next.questions);
  });
  it('a very long paste in the request box does not cost the saved project', () => {
    const data: Record<string, string> = {};
    const store = { getItem: (k: string) => data[k] ?? null, setItem: (k: string, v: string) => void (data[k] = v), removeItem: (k: string) => void delete data[k] };
    const text = 'Website for my salon with booking.';
    const messages = [toMessage(0, text, analyzeRulesOnly(text))];
    const brief = buildBrief(combine(messages).analysis);
    const state = { v: 1 as const, input: 'x'.repeat(25000), privateMode: false, chosenClient: null, project: { messages, choices: {}, sent: null, brief, autoBrief: brief, edits: NO_EDITS } };
    saveState(state, store);
    expect(loadState(store)?.project?.messages).toHaveLength(1);
    data[STORAGE_KEY] = JSON.stringify(state); // saved by an earlier version
    expect(loadState(store)?.project?.messages).toHaveLength(1);
  });
});

it('phone numbers and emails in the sent questions are masked too', async () => {
  const fetchImpl = vi.fn(async (_url: unknown, _init?: RequestInit) => new Response('{}', { status: 403 }));
  await analyzeWithGemini('Yes, call 90000 11111', { apiKey: 'k', fetchImpl: fetchImpl as unknown as typeof fetch, context: ['Can customers book by calling 98765 43210 or priya@example.com?'] });
  const body = String(fetchImpl.mock.calls[0][1]?.body);
  expect(body).not.toMatch(/98765|priya@|90000/);
  expect(body).toContain('calling [phone] or [email]?');
  expect(body).toContain('[phone 1]');
});

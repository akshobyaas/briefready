import { describe, expect, it } from 'vitest';
import { analyzeRulesOnly } from './analyze';
import { buildBrief, formatBrief, snapshotQuestions, FINISH_HEADING } from './brief';
import { EXAMPLES } from './examples';
import { finishLines, finishShare } from './finishLines';
import { NEW_REQUESTS } from './newRequests';
import { combine, toMessage, type Choice, type Message } from './project';
import { analyzeReply } from './reply';
import { computeScore, WEIGHTS } from './score';

/** Rules-only project; copies questions (and finish lines when every blocker is settled) before each reply. */
function flow(request: string) {
  const messages: Message[] = [toMessage(0, request, analyzeRulesOnly(request))];
  const choices: Record<string, Choice> = {};
  const state = () => {
    const view = combine(messages, choices);
    const lines = finishLines(view.analysis.points);
    return { view, lines, score: computeScore(view.analysis, finishShare(lines)), brief: buildBrief(view.analysis) };
  };
  return {
    state,
    reply(text: string, includeFinish?: boolean) {
      const s = state();
      const sent = snapshotQuestions(s.brief, includeFinish ?? s.view.analysis.ready ? s.lines : []);
      const ra = analyzeReply(text, sent, null);
      messages.push(toMessage(messages.length, text, ra.analysis, { sent, numbered: ra.numbered }));
      return state();
    },
    choose(id: string, c: Choice) {
      choices[id] = c;
    },
  };
}

describe('weights', () => {
  it('add up to 100', () => {
    expect(Object.values(WEIGHTS).reduce((a, b) => a + b, 0)).toBe(100);
  });
});

describe('S1: example 3 (dental, everything stated)', () => {
  // ROUND3.md expects 90+, but with its own weights the settled decisions (1-6, 8, 9) add up to exactly 88:
  // design, "done", domain and support are never mentioned. The score is not inflated to reach 90.
  it('is Ready to quote with a high score (88); Ask this first is not a blocker', () => {
    const { score } = flow(EXAMPLES[2].text).state();
    expect(score.ready).toBe(true);
    expect(score.total).toBe(88);
    expect(score.askFirst).not.toBeNull();
    expect(score.askFirst!.blocker).toBe(false);
  });
});

describe('S2: example 1 (very vague)', () => {
  it('is Not ready, under 25; Ask this first is purpose, pages or features', () => {
    const { score } = flow(EXAMPLES[0].text).state();
    expect(score.ready).toBe(false);
    expect(score.total).toBeLessThan(25);
    expect([1, 2, 3]).toContain(score.askFirst!.id);
  });
});

describe('S3: R1 before and after the reply', () => {
  it('rises, and is Ready only after the reply settles all 5 blockers', () => {
    const f = flow(EXAMPLES[1].text);
    const before = f.state().score;
    const after = f.reply("1. Just a catalogue, customers WhatsApp us to order 2. 5 pages 3. Under 10k 4. Launch on 1 Jan for our shop opening 5. I'll send the photos").score;
    expect(after.total).toBeGreaterThan(before.total);
    expect(before.ready).toBe(false);
    expect(after.ready).toBe(true);
    expect(after.rows.filter((r) => r.blocker).every((r) => r.status === 'settled')).toBe(true);
  });
});

describe('S4: a reply that changes the budget', () => {
  it('drops the budget to 0% and is Not ready until the user picks', () => {
    const f = flow(NEW_REQUESTS.portfolio.replace('Budget ₹15,000', 'Budget up to 15k'));
    const before = f.state().score;
    const after = f.reply('budget is 20k now, and 4 pages');
    const budget = after.score.rows.find((r) => r.id === 5)!;
    expect(before.rows.find((r) => r.id === 5)!.earned).toBe(13);
    expect(budget.status).toBe('changed');
    expect(budget.earned).toBe(0);
    expect(after.score.ready).toBe(false);
    f.choose(after.view.openConflicts[0].id, 'new');
    expect(f.state().score.rows.find((r) => r.id === 5)!.earned).toBe(13);
  });
});

describe('Ask this first', () => {
  it('breaks ties by the lower decision number', () => {
    // purpose, pages and features all missing (15 each): purpose first
    const { score } = flow('Need it by 10 Jan, budget ₹20,000.').state();
    expect(score.askFirst!.id).toBe(1);
  });
});

describe('impact bars', () => {
  it('show price, timeline and scope between 0 and 100', () => {
    const { score } = flow(EXAMPLES[1].text).state();
    for (const v of Object.values(score.impact)) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(100);
    }
    expect(flow(EXAMPLES[2].text).state().score.impact.Price).toBeGreaterThan(score.impact.Price);
  });
});

describe('D1: example 3 (contact form Confirmed)', () => {
  it('gives one finish line: contact form fields and destination, To be confirmed', () => {
    const { lines } = flow(EXAMPLES[2].text).state();
    expect(lines.map((l) => l.key)).toEqual(['contact-form']);
    expect(lines[0].status).toBe('tbc');
    expect(lines[0].question).toMatch(/fields/i);
  });

  it('puts finish lines in a separate optional block, numbered after the questions', () => {
    const s = flow(EXAMPLES[2].text).state();
    const text = formatBrief(s.brief, 'text', s.lines);
    expect(text).toContain(FINISH_HEADING.toUpperCase());
    const qs = s.brief.questions.length;
    expect(text).toMatch(new RegExp(`^${qs + 1}\\. Contact form: `, 'm'));
    expect(formatBrief(s.brief, 'text')).not.toContain('Contact form:');
  });
});

describe('D2: example 4 (login and payments Excluded)', () => {
  it('has no finish lines for login or payments', () => {
    const keys = flow(EXAMPLES[3].text).state().lines.map((l) => l.key);
    expect(keys).not.toContain('login');
    expect(keys).not.toContain('payments');
  });
});

describe('D3: candle store (UPI and cards Confirmed)', () => {
  it('asks whose gateway account receives the money', () => {
    const lines = flow(NEW_REQUESTS.candles).state().lines;
    const pay = lines.find((l) => l.key === 'payments');
    expect(pay).toBeTruthy();
    expect(pay!.question).toMatch(/payment-gateway account/);
  });
});

describe('D4: reply settles the contact-form finish line', () => {
  it('confirms it with the reply as evidence, and it counts toward decision 10', () => {
    const f = flow(EXAMPLES[2].text);
    const before = f.state();
    const after = f.reply('name, phone and message, to my email');
    const line = after.lines.find((l) => l.key === 'contact-form')!;
    expect(line.status).toBe('confirmed');
    expect(line.quote).toBe('name, phone and message, to my email');
    const d10 = (s: typeof before) => s.score.rows.find((r) => r.id === 10)!.earned;
    expect(d10(after)).toBeGreaterThan(d10(before));
    // never in the brief's details
    expect(after.brief.fields.some((x) => /finish line/i.test(x.value))).toBe(false);
  });

  it('a numbered answer to the finish-line question confirms it too', () => {
    const f = flow(EXAMPLES[2].text);
    const sent = snapshotQuestions(f.state().brief, f.state().lines);
    const n = sent.findIndex((q) => q.finish === 'contact-form') + 1;
    const nums = sent.map((_, i) => `${i + 1}. ${i + 1 === n ? 'name and phone only, to WhatsApp' : 'ok'}`).join(' ');
    const line = f.reply(nums).lines.find((l) => l.key === 'contact-form')!;
    expect(line.status).toBe('confirmed');
    expect(line.quote).toBe('name and phone only, to WhatsApp');
  });

  it('an Unclear or Excluded feature never gets a finish line', () => {
    const lines = finishLines(analyzeRulesOnly('Maybe a blog later. No contact form needed.').points);
    expect(lines).toEqual([]);
  });
});

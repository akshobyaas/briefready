import { describe, expect, it } from 'vitest';
import { analyzeRulesOnly, analyzeWithAi } from './analyze';
import { checkInput, looksEmpty } from './inputCheck';
import { RateLimiter } from './rateLimit';
import { isOnlySelf, parseThread } from './threadCleanup';
import type { Point } from './types';

describe('two budgets in one message', () => {
  it('makes both Unclear with "Which is final: X or Y?"', () => {
    const a = analyzeRulesOnly('Need a website for my salon. Budget ₹15,000. Actually we can spend 25k.');
    const budgets = a.points.filter((p) => p.decision === 5);
    expect(budgets.length).toBeGreaterThanOrEqual(2);
    expect(budgets.every((p) => p.label === 'Unclear')).toBe(true);
    expect(a.questions.find((q) => q.decision === 5)?.text).toBe('Which is final: ₹15,000 or ₹25,000?');
    expect(a.decisions[4].status).toBe('unclear');
  });

  it('keeps one budget said twice Confirmed', () => {
    const a = analyzeRulesOnly('Budget ₹15,000. Yes, 15k is the budget.');
    expect(a.points.filter((p) => p.decision === 5).every((p) => p.label === 'Confirmed')).toBe(true);
  });
});

describe('questions: the checklist wording wins over AI wording', () => {
  it('replaces an odd AI question for a checklist decision', () => {
    const ai: Point = { id: '', label: 'Unclear', decision: 4, statement: 'Before Diwali', quote: 'before Diwali', source: 'ai', reason: 'No year', question: "Which year's Diwali?" };
    const { analysis } = analyzeWithAi('Need a website before Diwali.', [ai]);
    expect(analysis.questions.map((q) => q.text)).not.toContain("Which year's Diwali?");
  });

  it('keeps AI wording for a point the checklist does not cover', () => {
    const ai: Point = { id: '', label: 'Unclear', decision: 'other', statement: 'Language', quote: 'local language', source: 'ai', reason: 'Which one?', question: 'Which local language: Kannada or Tamil?' };
    const { analysis } = analyzeWithAi('Need a website in local language.', [ai]);
    expect(analysis.questions.map((q) => q.text)).toContain('Which local language: Kannada or Tamil?');
  });
});

describe('input that is not a request', () => {
  it('rejects emoji or symbols only, with a friendly message', () => {
    expect(checkInput('🙏🙏🙏🙏🙏🙏🙏🙏🙏🙏🙏🙏')).toMatch(/words/);
    expect(checkInput('!!!!!!!!!!!!.....??')).toMatch(/words/);
    expect(checkInput('NEED A WEBSITE FOR MY BAKERY')).toBeNull();
  });

  it('spots a review that found nothing at all (gibberish)', () => {
    expect(looksEmpty(analyzeRulesOnly('asdkjh qwlekj zxmcnb'))).toBe(true);
    expect(looksEmpty(analyzeRulesOnly('NEED A WEBSITE FOR MY BAKERY ASAP. BUDGET 15K. NO LOGIN.'))).toBe(false);
  });

  it('reads a request in all capitals', () => {
    const a = analyzeRulesOnly('NEED A WEBSITE FOR MY BAKERY ASAP. BUDGET 15K. NO LOGIN.');
    expect(a.points.some((p) => p.label === 'Confirmed' && p.decision === 1)).toBe(true);
    expect(a.points.some((p) => p.label === 'Excluded')).toBe(true);
  });

  it('spots a chat with only your own messages', () => {
    expect(isOnlySelf(parseThread('[09/12, 10:02] Me: hi\n[09/12, 10:03] Me: what do you need?'))).toBe(true);
    expect(isOnlySelf(parseThread('[09/12, 10:02] Me: hi\n[09/12, 10:03] Priya: a site for my bakery'))).toBe(false);
  });

  it('names a reply in the reply messages', () => {
    expect(checkInput('', 'reply')).toMatch(/reply/);
    expect(checkInput('x'.repeat(5001), 'reply')).toMatch(/reply/);
  });
});

describe('rate limit', () => {
  it('allows 20 reviews per 10 minutes per visitor, then says when to retry', () => {
    const rl = new RateLimiter(20, 10 * 60_000);
    let now = 1_000_000;
    for (let i = 0; i < 20; i++) expect(rl.take('a', now + i).ok).toBe(true);
    const blocked = rl.take('a', now + 21);
    expect(blocked.ok).toBe(false);
    expect(blocked.retryAfterS).toBeGreaterThan(0);
    expect(rl.take('b', now + 21).ok).toBe(true);
    now += 10 * 60_000 + 50;
    expect(rl.take('a', now).ok).toBe(true);
  });

  it('forgets old visitors so memory stays small', () => {
    const rl = new RateLimiter(2, 1000, 3);
    for (let i = 0; i < 10; i++) rl.take(`v${i}`, i);
    expect(rl.size).toBeLessThanOrEqual(3);
  });
});

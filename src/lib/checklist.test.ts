import { describe, expect, it } from 'vitest';
import { CHECKLIST, isCovered } from './checklist';

describe('checklist', () => {
  it('has 12 items with blockers 1-5', () => {
    expect(CHECKLIST).toHaveLength(12);
    expect(CHECKLIST.filter((c) => c.blocker).map((c) => c.id)).toEqual([1, 2, 3, 4, 5]);
  });

  it('detects keywords', () => {
    expect(isCovered(5, 'Budget is ₹18,000')).toBe(true);
    expect(isCovered(5, 'around 15k')).toBe(true);
    expect(isCovered(11, 'we own priyabakes.in')).toBe(true);
    expect(isCovered(4, 'Go live by 10 Jan')).toBe(true);
  });

  it('ignores keywords used in another sense', () => {
    expect(isCovered(2, 'Online store for my home bakery')).toBe(false);
    expect(isCovered(4, 'Before ordering they must log in')).toBe(false);
    expect(isCovered(11, 'want it in 2 weeks')).toBe(false);
  });

  it('treats "budget not discussed" as not covered', () => {
    expect(isCovered(5, 'Budget not discussed.')).toBe(false);
    expect(isCovered(5, 'Budget is TBD')).toBe(false);
  });
});

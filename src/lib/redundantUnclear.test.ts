import { describe, expect, it } from 'vitest';
import { analyzeWithAi, hasConcreteValue } from './analyze';
import { EXAMPLES } from './examples';
import type { Point } from './types';

const ai = (label: Point['label'], decision: Point['decision'], quote: string): Point => ({
  id: '', label, decision, statement: quote, quote, source: 'ai',
  ...(label === 'Unclear' ? { reason: 'No event named.', question: 'Is there an event behind this date?' } : {}),
});
const ex = (n: number) => EXAMPLES[n - 1].text;
const deadline = (points: Point[]) => points.filter((p) => p.decision === 4).map((p) => `${p.source} ${p.label} ${p.quote}`);

describe('AI Unclear points that only re-flag a confirmed concrete value', () => {
  it('example 4: "in 2 weeks" stays Confirmed when the AI marks it Unclear (live output)', () => {
    const { analysis } = analyzeWithAi(ex(4), [
      ai('Confirmed', 1, 'Simple site for my yoga classes.'),
      ai('Excluded', 3, 'No login needed'),
      ai('Excluded', 3, 'no online payments'),
      ai('Confirmed', 3, 'people will just WhatsApp me to book.'),
      ai('Unclear', 4, 'Want it in 2 weeks.'),
    ]);
    expect(deadline(analysis.points)).toEqual(['rule Confirmed Want it in 2 weeks']);
    expect(analysis.decisions.find((d) => d.item.id === 4)!.status).toBe('settled');
    expect(analysis.questions.some((q) => q.decision === 4)).toBe(false);
    // the rest of example 4 is unchanged
    expect(analysis.points.filter((p) => p.label === 'Excluded').map((p) => p.quote)).toEqual(['No login needed', 'no online payments']);
    expect(analysis.points.some((p) => p.label === 'Unclear' && p.quote === 'Simple')).toBe(true);
  });

  it('keeps the AI point when the quote has a vague word', () => {
    const { analysis } = analyzeWithAi('Need a site. Want it in 2 weeks or so, ASAP.', [ai('Unclear', 4, 'Want it in 2 weeks or so, ASAP')]);
    // not dropped as redundant: the deadline stays Unclear (the overlapping rule "ASAP" point may be the one shown)
    expect(analysis.decisions.find((d) => d.item.id === 4)!.status).toBe('unclear');
    expect(deadline(analysis.points).some((p) => p.includes('Unclear'))).toBe(true);
  });

  it('keeps the AI point when the quote has a negation', () => {
    const text = 'Site for my cafe. Budget is ₹20,000, not more.';
    const { analysis } = analyzeWithAi(text, [ai('Unclear', 5, 'Budget is ₹20,000, not more')]);
    expect(analysis.points.some((p) => p.source === 'ai' && p.decision === 5)).toBe(true);
  });

  it('keeps the AI point when the rule value is not concrete', () => {
    const text = 'Site for my cafe, launch soon after Diwali.';
    const { analysis } = analyzeWithAi(text, [ai('Unclear', 4, 'launch soon after Diwali')]);
    expect(analysis.points.some((p) => p.source === 'ai' && p.decision === 4)).toBe(true);
  });

  it('keeps the AI point when its quote is about something else in the sentence', () => {
    const text = 'Want it in 2 weeks for the studio opening, though the opening date may change.';
    const { analysis } = analyzeWithAi(text, [ai('Unclear', 4, 'the opening date may change')]);
    expect(analysis.points.some((p) => p.source === 'ai' && p.quote === 'the opening date may change')).toBe(true);
  });

  it('does not touch the contradiction example', () => {
    const { analysis } = analyzeWithAi(ex(5), [ai('Unclear', 3, 'Before ordering they must log in so we can track orders.')]);
    expect(analysis.questions.filter((q) => q.decision === 3).map((q) => q.text)[0]).toMatch(/guests/);
  });

  it('works for a ₹ amount and a page count too', () => {
    const text = 'We need a 5-page website. Budget is ₹18,000.';
    const { analysis } = analyzeWithAi(text, [ai('Unclear', 5, 'Budget is ₹18,000.'), ai('Unclear', 2, '5-page')]);
    expect(analysis.points.filter((p) => p.source === 'ai')).toEqual([]);
    expect(analysis.decisions.find((d) => d.item.id === 5)!.status).toBe('settled');
  });
});

describe('hasConcreteValue', () => {
  it.each(['Want it in 2 weeks', 'Go live by 10 Jan', 'by this Saturday', 'Budget is ₹18,000', 'Rs. 20,000', '15k', '5-page', 'within three days', '10/01'])(
    '%s is concrete',
    (q) => expect(hasConcreteValue(q)).toBe(true),
  );
  it.each(['ASAP', 'next week', 'soon', 'affordable', 'a few pages', 'website for my business'])('%s is not concrete', (q) =>
    expect(hasConcreteValue(q)).toBe(false),
  );
});

import { describe, expect, it } from 'vitest';
import { analyzeWithAi } from './analyze';
import { EXAMPLES } from './examples';
import type { Point } from './types';

const ai = (label: Point['label'], decision: Point['decision'], quote: string): Point => ({
  id: '', label, decision, statement: quote, quote, source: 'ai',
  ...(label === 'Unclear' ? { reason: 'Vague.', question: 'What do you mean?' } : {}),
});
const ex = (n: number) => EXAMPLES[n - 1].text;
const status = (a: ReturnType<typeof analyzeWithAi>['analysis'], id: number) => a.decisions.find((d) => d.item.id === id)!.status;

describe('AI Unclear points already split into a vague word and a Confirmed part', () => {
  it('example 4: "Simple site for my yoga classes" marked Unclear (live output) leaves Project settled', () => {
    const { analysis } = analyzeWithAi(ex(4), [
      ai('Unclear', 1, 'Simple site for my yoga classes'),
      ai('Excluded', 3, 'No login needed'),
      ai('Excluded', 3, 'no online payments'),
      ai('Confirmed', 3, 'people will just WhatsApp me to book'),
      ai('Confirmed', 4, 'Want it in 2 weeks'),
    ]);
    expect(analysis.points.some((p) => p.source === 'ai' && p.label === 'Unclear')).toBe(false);
    expect(status(analysis, 1)).toBe('settled');
    expect(analysis.points.some((p) => p.label === 'Unclear' && p.quote === 'Simple')).toBe(true);
    expect(analysis.points.some((p) => p.label === 'Confirmed' && p.decision === 1 && /yoga classes/.test(p.quote))).toBe(true);
  });

  it('keeps the AI point when part of the quote is neither the vague word nor Confirmed', () => {
    const text = 'Simple site for my yoga classes and maybe a shop for mats.';
    const { analysis } = analyzeWithAi(text, [ai('Unclear', 1, 'Simple site for my yoga classes and maybe a shop for mats')]);
    // the project stays Unclear (here through the rule point for "maybe", which the duplicate check keeps)
    expect(status(analysis, 1)).toBe('unclear');
    expect(analysis.points.some((p) => p.label === 'Unclear' && p.decision === 1 && /maybe/.test(p.quote))).toBe(true);
  });

  it('when the Confirmed part belongs to another decision, the rule point for the vague word is kept instead', () => {
    const text = 'Simple site. Budget is ₹20,000.';
    const { analysis } = analyzeWithAi(text, [ai('Unclear', 1, 'Simple site. Budget is ₹20,000.')]);
    // the AI quote also covers the confirmed budget, so the rule's short "Simple" point stands for it
    expect(analysis.points.some((p) => p.source === 'ai')).toBe(false);
    expect(analysis.points.some((p) => p.label === 'Unclear' && p.quote === 'Simple')).toBe(true);
    expect(analysis.points.some((p) => p.label === 'Confirmed' && p.decision === 5)).toBe(true);
  });

  it('keeps the AI point when its quote has no vague word', () => {
    const { analysis } = analyzeWithAi(ex(4), [ai('Unclear', 1, 'site for my yoga classes')]);
    expect(analysis.points.some((p) => p.source === 'ai' && p.label === 'Unclear')).toBe(true);
  });

  it('example 2: the AI "simple website like Amazon..." point is still reduced to the rule points', () => {
    const { analysis } = analyzeWithAi(ex(2), [ai('Unclear', 1, 'I need a simple website like Amazon for my clothing business.')]);
    expect(analysis.points.filter((p) => p.label === 'Unclear').map((p) => p.quote).sort()).toEqual(
      ['affordable', 'like Amazon', 'ready next week', 'simple'].sort(),
    );
  });
});

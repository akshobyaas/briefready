import { describe, expect, it } from 'vitest';
import { verifyPoints } from './evidence';
import type { Point } from './types';

const pt = (label: Point['label'], quote: string, decision: Point['decision'] = 3): Point => ({
  id: quote, label, decision, statement: quote, quote, source: 'ai',
});

describe('verifyPoints', () => {
  const client = "No login needed and no online payments, people will just WhatsApp me to book. Want it in 2 weeks 🙏";

  it('keeps points whose quote is in the client text (ignoring case, spacing, quote marks, emoji)', () => {
    const { kept, dropped } = verifyPoints([pt('Confirmed', 'WHATSAPP  me to book'), pt('Confirmed', 'want it in 2 weeks')], client);
    expect(kept).toHaveLength(2);
    expect(dropped).toHaveLength(0);
  });

  it('drops points whose quote is not there (invented requirements)', () => {
    const { kept, dropped } = verifyPoints([pt('Confirmed', 'customer login with OTP'), pt('Unclear', 'modern design')], client);
    expect(kept).toHaveLength(0);
    expect(dropped).toHaveLength(2);
  });

  it('drops points with an empty quote', () => {
    expect(verifyPoints([pt('Confirmed', '')], client).kept).toHaveLength(0);
  });

  it('turns a Confirmed point into Unclear when a negation is within 3 words before the quote', () => {
    const { kept } = verifyPoints([pt('Confirmed', 'login'), pt('Confirmed', 'online payments')], client);
    expect(kept.map((p) => p.label)).toEqual(['Unclear', 'Unclear']);
    expect(kept[0].reason).toBeTruthy();
    expect(kept[0].question).toBeTruthy();
  });

  it('handles "dont" without an apostrophe and curly apostrophes', () => {
    expect(verifyPoints([pt('Confirmed', 'buy online')], 'they dont buy online').kept[0].label).toBe('Unclear');
    expect(verifyPoints([pt('Confirmed', 'buy online')], 'they don’t buy online').kept[0].label).toBe('Unclear');
  });

  it('leaves Excluded points alone and ignores far-away negations', () => {
    const { kept } = verifyPoints([pt('Excluded', 'No login needed'), pt('Confirmed', 'want it in 2 weeks')], client);
    expect(kept.map((p) => p.label)).toEqual(['Excluded', 'Confirmed']);
  });

  it('does not look past a clause break', () => {
    expect(verifyPoints([pt('Confirmed', 'we need a login')], 'No, we need a login').kept[0].label).toBe('Confirmed');
  });
});

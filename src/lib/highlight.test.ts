import { describe, expect, it } from 'vitest';
import { highlightSegments } from './highlight';
import type { Point } from './types';

const pt = (id: string, label: Point['label'], quote: string): Point => ({ id, label, decision: 1, statement: quote, quote, source: 'ai' });
const labelOf = (segs: ReturnType<typeof highlightSegments>, word: string) => segs.find((s) => s.text.includes(word))?.label;

describe('highlightSegments', () => {
  const text = 'Simple site for my yoga classes. No login needed.';

  it('shows a vague word inside a Confirmed quote as unclear', () => {
    const segs = highlightSegments(text, [pt('c', 'Confirmed', 'Simple site for my yoga classes'), pt('u', 'Unclear', 'Simple')]);
    expect(labelOf(segs, 'Simple')).toBe('Unclear');
    expect(labelOf(segs, 'site for my yoga')).toBe('Confirmed');
  });

  it('does not depend on the order of the points', () => {
    const segs = highlightSegments(text, [pt('u', 'Unclear', 'Simple'), pt('c', 'Confirmed', 'Simple site for my yoga classes')]);
    expect(labelOf(segs, 'Simple')).toBe('Unclear');
  });

  it('keeps every covering point id, so tapping the Confirmed point still outlines the vague word', () => {
    const segs = highlightSegments(text, [pt('c', 'Confirmed', 'Simple site for my yoga classes'), pt('u', 'Unclear', 'Simple')]);
    expect(segs.find((s) => s.text === 'Simple')?.ids.sort()).toEqual(['c', 'u']);
  });

  it('shows Excluded over Confirmed, and leaves unquoted text plain', () => {
    const segs = highlightSegments(text, [pt('c', 'Confirmed', 'login needed'), pt('x', 'Excluded', 'No login needed')]);
    expect(labelOf(segs, 'login')).toBe('Excluded');
    expect(labelOf(segs, 'yoga')).toBeNull();
    expect(segs.map((s) => s.text).join('')).toBe(text);
  });
});

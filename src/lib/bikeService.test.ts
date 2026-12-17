/** Regression from the preview: "drop" inside a noun phrase, and booking wording filed only under Project. */
import { describe, expect, it } from 'vitest';
import { analyzeRulesOnly, analyzeWithAi } from './analyze';
import { finishLines } from './finishLines';
import { BIKE_SERVICE as T } from './pairs';
import type { Analysis, Point } from './types';

const ai = (partial: Partial<Point>[]): Point[] =>
  partial.map((p, i) => ({ id: `a${i + 1}`, label: 'Confirmed', decision: 'other', statement: p.quote ?? '', quote: '', source: 'ai', ...p }) as Point);
const features = (a: Analysis, label = 'Confirmed') => a.points.filter((p) => p.decision === 3 && p.label === label);

const AI = ai([
  { decision: 1, quote: 'want a website so customers can book service slot online and see our prices for general service, oil change etc.', statement: 'Website where customers book service slots and see prices' },
  { label: 'Excluded', decision: 3, quote: 'drop option', statement: 'No option' },
  { label: 'Excluded', decision: 3, quote: 'pickup and drop option', statement: 'No pickup and drop' },
  { label: 'Excluded', decision: 'other', quote: 'dont want any app', statement: 'No app' },
]);

describe.each([['rules only', () => analyzeRulesOnly(T)], ['with AI', () => analyzeWithAi(T, AI).analysis]])('bike service request, %s', (_, run) => {
  const a = run();
  it('excludes only the app', () => {
    const out = a.points.filter((p) => p.label === 'Excluded');
    expect(out.map((p) => p.quote).join()).toMatch(/^dont want any app(,dont want any app)?$/);
    expect(a.points.some((p) => /^no option/i.test(p.statement))).toBe(false);
  });
  it('confirms pickup and drop, and booking with its finish line', () => {
    expect(features(a).some((p) => /pickup and drop/i.test(p.quote))).toBe(true);
    const booking = features(a).find((p) => /book service slot/.test(p.quote))!;
    expect(booking).toBeDefined();
    expect(finishLines(a.points).find((f) => f.key === 'booking')?.featurePointIds).toContain(booking.id);
  });
});

describe('"drop" as part of a name', () => {
  it.each(['pickup and drop', 'pick and drop', 'pick-up & drop', 'pickup/drop', 'pick up and drop off service', 'drop-off', 'drop down menu', 'a dropdown', 'wash and cut option', 'drag and drop upload'])(
    'is not an exclusion: %s',
    (thing) => {
      for (const s of [`also ${thing}.`, `We need ${thing}.`, `Website with booking and ${thing}`])
        expect(analyzeRulesOnly(`Website for my garage. ${s}`).points.filter((p) => p.label === 'Excluded'), s).toEqual([]);
    },
  );
  it.each([
    ['drop the map', /map/i],
    ['skip the gallery', /gallery/i],
    ['remove booking', /booking/i],
    ['drop the pickup and drop option', /pickup and drop/i],
    ['pickup and drop not needed', /pickup and drop/i],
    ['please drop the loyalty card', /loyalty card/i],
  ])('is still an exclusion as a verb: %s', (text, name) => {
    const out = analyzeRulesOnly(`Website for my garage. ${text}.`).points.filter((p) => p.label === 'Excluded');
    expect(out).toHaveLength(1);
    expect(out[0].statement).toMatch(name);
  });
  it.each(['remove option', 'and drop feature', "don't need the option", 'option not needed', 'skip that part'])('never excludes something without a name: %s', (text) => {
    expect(analyzeRulesOnly(`Website for my garage. ${text}.`).points.filter((p) => p.label === 'Excluded')).toEqual([]);
  });
});

describe('booking wording is a feature', () => {
  it.each(['customers can book service slot online', 'patients can book an appointment', 'slot booking', 'guests can reserve a table', 'people can book'])('%s', (s) => {
    const text = `I want a website so ${s}.`;
    const a = analyzeRulesOnly(text);
    expect(features(a).some((p) => /book|reserve/i.test(p.quote))).toBe(true);
    const b = analyzeWithAi(text, ai([{ decision: 1, quote: text }])).analysis;
    expect(features(b).some((p) => /book|reserve/i.test(p.quote))).toBe(true);
    expect(finishLines(b.points).map((f) => f.key)).toContain('booking');
  });
  it('also when the client writes in another script', () => {
    const text = 'मुझे वेबसाइट चाहिए जिस पर ग्राहक स्लॉट बुक कर सकें।';
    const a = analyzeWithAi(text, ai([{ decision: 1, quote: text, statement: 'Website where customers can book slots' }])).analysis;
    expect(features(a)).toHaveLength(1);
  });
});

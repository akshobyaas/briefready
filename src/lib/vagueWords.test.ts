import { describe, expect, it } from 'vitest';
import { findVagueMatches } from './vagueWords';

const quotes = (t: string) => findVagueMatches(t).map((m) => m.quote);

describe('findVagueMatches', () => {
  it('matches whole words case-insensitively', () => {
    expect(quotes('Need it ASAP, should look Modern')).toEqual(['ASAP', 'Modern']);
  });

  it('does not match inside other words', () => {
    expect(quotes('breakfast menu, fullstack, simpler')).toEqual([]);
  });

  it('flags a phrase inside a longer matched phrase once', () => {
    const m = findVagueMatches('It should be fast loading and ready next week');
    expect(m.map((x) => x.quote)).toEqual(['fast loading', 'next week']);
    expect(m[0].group.key).toBe('quality');
  });

  it('only flags about/around/approximately before a number, and keeps the quantity', () => {
    expect(quotes('Home, About, Services')).toEqual([]);
    expect(quotes('a catalogue of about 200 products')).toEqual(['about 200 products']);
    expect(quotes('Budget around 15k.')).toEqual(['around 15k']);
    expect(quotes('budget around 10-12k')).toEqual(['around 10-12k']);
  });

  it('knows the Kannada/Hindi time and money words', () => {
    const m = findVagueMatches('Budget kammi, bega beku. jaldi');
    expect(m.map((x) => [x.quote, x.group.key])).toEqual([
      ['Budget kammi', 'money'],
      ['bega beku', 'time'],
      ['jaldi', 'time'],
    ]);
  });

  it('gives each group its reason', () => {
    const [m] = findVagueMatches('like Amazon');
    expect(m.group.reason).toMatch(/hundreds of features/);
  });
});

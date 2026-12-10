import { describe, expect, it } from 'vitest';
import { findAllQuotes, findQuote, normalize, quoteAppearsIn } from './normalize';

describe('normalize', () => {
  it('folds case, whitespace, curly quotes and dashes', () => {
    expect(normalize('  Don’t   NEED\n“Login”  ')).toBe('don\'t need "login"');
    expect(normalize('10–12k')).toBe('10-12k');
  });

  it('treats emoji as spaces', () => {
    expect(normalize('need a site 🙏🏽 asap')).toBe('need a site asap');
    expect(normalize('great👍thanks')).toBe('great thanks');
  });
});

describe('findQuote', () => {
  const text = 'Hi,  need a SITE for my bakery 🍰 — menu and photos.';

  it('finds a quote despite case and spacing differences and maps back to the original', () => {
    const span = findQuote(text, 'need a site for my bakery');
    expect(span).not.toBeNull();
    expect(text.slice(span!.start, span!.end)).toBe('need a SITE for my bakery');
  });

  it('returns null when the quote is not there', () => {
    expect(findQuote(text, 'online payments')).toBeNull();
    expect(findQuote(text, '   ')).toBeNull();
  });

  it('finds every occurrence', () => {
    expect(findAllQuotes('menu, menu and MENU', 'menu')).toHaveLength(3);
  });

  it('matches apostrophes of any kind', () => {
    expect(quoteAppearsIn("they don't buy online", 'they don’t buy online')).toBe(true);
  });
});

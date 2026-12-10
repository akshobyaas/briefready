import { describe, expect, it } from 'vitest';
import { hasNegationBefore, isNegationWord } from './negation';

describe('isNegationWord', () => {
  it.each(['no', 'No', 'not', "don't", 'dont', 'don’t', 'without', 'never', "shouldn't", "doesn't", 'cannot'])('%s is a negation', (w) => {
    expect(isNegationWord(w)).toBe(true);
  });
  it.each(['now', 'know', 'note', 'login', 'nothingness'])('%s is not a negation', (w) => {
    expect(isNegationWord(w)).toBe(false);
  });
});

describe('hasNegationBefore', () => {
  const at = (text: string, word: string) => hasNegationBefore(text, text.indexOf(word));

  it('finds a negation within 3 words before', () => {
    expect(at('No login needed', 'login')).toBe(true);
    expect(at("we don't need online payments", 'online')).toBe(true);
    expect(at("Customers shouldn't need an account", 'account')).toBe(true);
  });

  it('ignores negations more than 3 words before', () => {
    expect(at('No problem at all, we need a login', 'login')).toBe(false);
    expect(at('not sure about it but we want payments', 'payments')).toBe(false);
  });

  it('stops at clause breaks', () => {
    expect(at('No, we need a login', 'login')).toBe(false);
    expect(at('Not this. Login please', 'Login')).toBe(false);
  });
});

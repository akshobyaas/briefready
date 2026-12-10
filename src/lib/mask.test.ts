import { describe, expect, it } from 'vitest';
import { maskContacts, unmask } from './mask';

describe('maskContacts', () => {
  it('masks Indian and international phone numbers', () => {
    const { text, map } = maskContacts('Call me on +91 98765 43210 or 080-2345 6789, or 9876543210.');
    expect(text).toBe('Call me on [phone 1] or [phone 2], or [phone 3].');
    expect(map['[phone 1]']).toBe('+91 98765 43210');
    expect(map['[phone 3]']).toBe('9876543210');
  });

  it('masks email addresses', () => {
    const { text, map } = maskContacts('Mail priya.bakes@gmail.com or info@shop.co.in');
    expect(text).toBe('Mail [email 1] or [email 2]');
    expect(map['[email 2]']).toBe('info@shop.co.in');
  });

  it('leaves amounts, dates, counts and ranges alone', () => {
    const input = 'Budget is ₹18,000 or 1,50,000. Go live by 10/01/2027. About 200 products. Budget around 10-12k. Rs 25000.';
    expect(maskContacts(input).text).toBe(input);
  });

  it('round-trips with unmask', () => {
    const input = 'WhatsApp 98450 12345 for orders, email a@b.com';
    const { text, map } = maskContacts(input);
    expect(text).not.toContain('98450');
    expect(unmask(text, map)).toBe(input);
    expect(unmask('Use [phone 9]', map)).toBe('Use [phone 9]');
  });
});

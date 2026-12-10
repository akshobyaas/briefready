import { describe, expect, it } from 'vitest';
import { checkInput } from './inputCheck';

describe('checkInput', () => {
  it('rejects empty, short and very long text', () => {
    expect(checkInput('   ')).toMatch(/paste/i);
    expect(checkInput('need site')).toMatch(/too short/i);
    expect(checkInput('a'.repeat(5001))).toMatch(/5,000/);
  });
  it('accepts a normal request', () => {
    expect(checkInput('Need a website for my business ASAP.')).toBeNull();
    expect(checkInput('a'.repeat(5000))).toBeNull();
  });
});

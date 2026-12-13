/**
 * Mask phone numbers and email addresses before client text is sent to the AI, and put them back
 * in what the AI returns. Pure functions. Kept free of runtime imports so the server function can
 * use it directly.
 */

export interface Masked {
  text: string;
  /** Placeholder -> original value, e.g. "[phone 1]" -> "+91 98765 43210". */
  map: Record<string, string>;
}

const EMAIL = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.\p{L}{2,}/gu;
// a run of digits with spaces, dashes, dots or brackets between them; counted as a phone number
// only when it holds 8-15 digits (so amounts like "18,000", dates like "10/12" and "10-12k" stay)
const PHONE = /(?<![\p{L}\p{N}₹$])\+?\(?\d[\d ().-]{6,}\d(?![\p{L}\p{N}])/gu;

export function maskContacts(input: string): Masked {
  const map: Record<string, string> = {};
  let emails = 0;
  let phones = 0;
  let text = input.replace(EMAIL, (m) => {
    const key = `[email ${++emails}]`;
    map[key] = m;
    return key;
  });
  const maskPhone = (m: string): string => {
    const digits = m.replace(/\D/g, '').length;
    if (digits < 8 || digits > 15) return m;
    const key = `[phone ${++phones}]`;
    map[key] = m;
    return key;
  };
  text = text.replace(PHONE, (m) => {
    if (m.replace(/\D/g, '').length <= 15) return maskPhone(m);
    // several numbers written side by side ("9876543210 9123456780"): group the space-separated
    // parts into numbers of at most 13 digits (+91 and 10 digits fits) and mask each one
    const parts = m.split(/(\s+)/);
    let out = '';
    let cur = '';
    let curDigits = 0;
    for (let k = 0; k < parts.length; k += 2) {
      const part = parts[k];
      const d = part.replace(/\D/g, '').length;
      if (cur && curDigits + d > 13) {
        out += maskPhone(cur) + parts[k - 1];
        cur = '';
        curDigits = 0;
      }
      cur += (cur ? parts[k - 1] : '') + part;
      curDigits += d;
    }
    return out + maskPhone(cur);
  });
  return { text, map };
}

/** Put the original phone numbers and emails back in place of their placeholders. */
export function unmask(text: string, map: Record<string, string>): string {
  return text.replace(/\[(?:phone|email) \d+\]/g, (key) => map[key] ?? key);
}

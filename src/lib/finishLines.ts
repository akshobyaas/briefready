/**
 * Definition-of-done suggestions (Improvement 3): for each Confirmed feature, a checkable finish line
 * to agree with the client. The templates are fixed in code; a suggestion stays "To be confirmed"
 * until a client reply answers it. Pure functions.
 */

import type { Point } from './types';

export interface FinishTemplate {
  key: string;
  feature: string;
  /** What has to be agreed. */
  line: string;
  /** The question for the client. */
  question: string;
  /** Finds the feature in a Confirmed point (statement or quote). */
  detect: RegExp;
  /** Finds a free-text answer to the question in a client reply (one sentence). */
  answer?: RegExp;
}

export const FINISH_TEMPLATES: FinishTemplate[] = [
  {
    key: 'contact-form',
    feature: 'Contact form',
    line: 'Fields and where messages go',
    question: 'Which fields (name, phone, email, message)? Should messages go to email or WhatsApp?',
    detect: /\b(?:contact|enquiry|inquiry|feedback)\s+form\b/i,
    answer: /\b(?:name|phone|mobile|number|email|e-mail|message|address)\b[^.!?\n]*\b(?:email|e-mail|mail|inbox|whatsapp|gmail|reception)\b/i,
  },
  {
    key: 'whatsapp',
    feature: 'WhatsApp button',
    line: 'Number and opening message',
    question: 'Which WhatsApp number? Should it open with a ready message, like "Hi, I saw your website"?',
    detect: /\bwhatsapp\b/i,
    answer: /(?:\b\d[\d\s-]{8,}\d\b|\[phone \d+\])[^.!?\n]*|\b(?:same|my|our|this)\s+(?:whatsapp\s+)?number\b[^.!?\n]*/i,
  },
  {
    key: 'booking',
    feature: 'Booking or appointments',
    line: 'What is booked, slots, confirmation',
    question: 'What can be booked, in which time slots? Should customers get confirmation by WhatsApp, SMS or email?',
    detect: /\b(?:book|booking|bookings|appointments?|reserve|reservations?|trial\s+(?:class|session)(?:es|s)?)\b/i,
    answer: /\b(?:slots?|\d{1,2}\s*(?:am|pm)|morning|evening|hour|minutes?)\b[^.!?\n]*\b(?:confirm\w*|sms|whatsapp|email)\b/i,
  },
  {
    key: 'payments',
    feature: 'Online payments',
    line: 'Methods and account owner',
    question: 'Which methods (UPI, cards)? Whose payment-gateway account will receive the money?',
    detect: /\b(?:online\s+payments?|payment\s+gateway|pay\s+(?:by|via|online|through)|upi|razorpay|online\s+fee\s+payment)\b/i,
    answer: /\b(?:razorpay|paytm|phonepe|cashfree|instamojo|stripe|gateway|(?:my|our|his|her)\s+(?:own\s+)?(?:bank\s+)?account)\b[^.!?\n]*/i,
  },
  {
    key: 'login',
    feature: 'Login or accounts',
    line: 'Who logs in and how',
    question: 'Who needs to log in? Can they sign up themselves, or do you add them?',
    detect: /\b(?:log\s?in|sign\s?in|sign\s?up|accounts?|member(?:ship)?\s+(?:login|area|portal))\b/i,
    answer: /\b(?:sign\s?up\s+(?:themselves|on their own)|(?:we|i)\s+(?:will\s+)?add\s+them|self[\s-]sign)\b[^.!?\n]*/i,
  },
  {
    key: 'catalogue',
    feature: 'Product catalogue or store',
    line: 'Number of products and who updates',
    question: 'How many products at launch, and who will add new ones? Any sizes or colours?',
    detect: /\b(?:catalog(?:ue)?|online\s+(?:store|shop)|e-?commerce|product\s+(?:list|catalog(?:ue)?))\b/i,
    answer: /\b\d+\s+products?\b[^.!?\n]*/i,
  },
  {
    key: 'gallery',
    feature: 'Gallery or portfolio',
    line: 'Number of photos and categories',
    question: 'Roughly how many photos, in which categories?',
    detect: /\b(?:gallery|portfolio|(?:photos?|pictures?|images?)\s+of\s+(?:our|my|the)\s+\w+)\b/i,
    answer: /\b\d+\s+(?:photos?|pictures?|images?)\b[^.!?\n]*/i,
  },
  {
    key: 'blog',
    feature: 'Blog',
    line: 'Who writes and how often',
    question: 'Who will write posts, and how often?',
    detect: /\bblog\b/i,
    answer: /\b(?:posts?|articles?)\b[^.!?\n]*\b(?:week|month|daily|weekly|monthly)\b[^.!?\n]*/i,
  },
  {
    key: 'languages',
    feature: 'More than one language',
    line: 'Which languages and who translates',
    question: 'Which languages, and who will provide the translated text?',
    detect: /^languages:/i,
    answer: /\b(?:translat\w*)\b[^.!?\n]*/i,
  },
  {
    key: 'admin',
    feature: 'Admin panel',
    line: 'What the admin can change',
    question: 'What should you be able to change yourself (prices, photos, text)?',
    detect: /\b(?:admin\s+(?:panel|dashboard)|dashboard)\b/i,
  },
  {
    key: 'mobile',
    feature: 'Mobile friendly',
    line: 'Devices to check',
    question: 'Should we check it on specific phones, or common Android and iPhone sizes?',
    detect: /\bmobile[\s-]friendly\b/i,
  },
  {
    key: 'seo',
    feature: 'SEO friendly',
    line: 'What "SEO done" means',
    question: 'Which pages matter most for Google, and should I set up Google Search Console?',
    detect: /\bseo\b/i,
  },
];

export const getTemplate = (key: string) => FINISH_TEMPLATES.find((t) => t.key === key);

export interface FinishLine {
  key: string;
  feature: string;
  line: string;
  question: string;
  /** The Confirmed points the feature was found in. */
  featurePointIds: string[];
  status: 'tbc' | 'confirmed';
  /** Confirmed: the client's words and the point they come from. */
  quote?: string;
  pointId?: string;
}

/** The finish-line point for a template, from a client's answer (decision "other", never a brief field). */
export function finishPoint(key: string, quote: string, id: string, answer?: number): Point {
  const t = getTemplate(key)!;
  return { id, label: 'Confirmed', decision: 'other', statement: `${t.feature} finish line: ${quote}`, quote, source: 'rule', finish: key, ...(answer ? { answer } : {}) };
}

/**
 * Finish lines for the Confirmed features in `points` (never for Unclear or Excluded ones). A finish line
 * is Confirmed when a point with its key (`finish`) is among the points.
 */
export function finishLines(points: Point[]): FinishLine[] {
  // features are what is built (1), its features (3) and other details like languages, not a list of pages
  const confirmed = points.filter((p) => p.label === 'Confirmed' && !p.finish && !p.business && (p.decision === 1 || p.decision === 3 || p.decision === 'other'));
  const dropped = points.filter((p) => p.label === 'Excluded' && p.drop);
  const out: FinishLine[] = [];
  for (const t of FINISH_TEMPLATES) {
    if (dropped.some((p) => t.detect.test(p.quote))) continue;
    const hits = confirmed.filter((p) => {
      if (t.key === 'languages') return t.detect.test(p.statement);
      // "people will just WhatsApp me to book": booking happens on WhatsApp, not on the site
      if (t.key === 'booking' && /whatsapp\s+(?:me|us)\s+to\s+book/i.test(p.quote)) return false;
      return t.detect.test(p.statement) || t.detect.test(p.quote);
    });
    if (!hits.length) continue;
    const done = points.find((p) => p.label === 'Confirmed' && p.finish === t.key);
    out.push({
      key: t.key,
      feature: t.feature,
      line: t.line,
      question: t.question,
      featurePointIds: hits.map((p) => p.id),
      status: done ? 'confirmed' : 'tbc',
      ...(done ? { quote: done.quote, pointId: done.id } : {}),
    });
  }
  return out;
}

/** Share of finish lines confirmed (0 when there are none): counts toward decision 10 in the score. */
export function finishShare(lines: FinishLine[]): number {
  return lines.length ? lines.filter((l) => l.status === 'confirmed').length / lines.length : 0;
}

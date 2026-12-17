/** The 12-item decision checklist and keyword coverage. Items 1-5 are blockers. */

import type { ChecklistItem } from './types';

export const CHECKLIST: ChecklistItem[] = [
  {
    id: 1, title: 'What is being built, and its purpose', short: 'Project', affects: ['Scope'], blocker: true,
    question: 'What should this mainly do: show your business, take enquiries, take bookings, or sell online?',
  },
  {
    id: 2, title: 'Pages or screens', short: 'Pages', affects: ['Price', 'Timeline'], blocker: true,
    question: 'Roughly how many pages: 1 (single page), 3-5, or more than 5? Which ones?',
  },
  {
    id: 3, title: 'Key features', short: 'Features', affects: ['Price', 'Timeline'], blocker: true,
    question: 'Which of these do you need: contact form, WhatsApp button, booking, online payments, customer login?',
  },
  {
    id: 4, title: 'Deadline, and the event behind it', short: 'Deadline', affects: ['Timeline'], blocker: true,
    question: 'Is this for a launch or event? What date must it be live?',
  },
  {
    id: 5, title: 'Budget range', short: 'Budget', affects: ['Price'], blocker: true,
    question: 'Which range fits: under ₹10,000, ₹10,000-25,000, or above ₹25,000?',
  },
  {
    id: 6, title: 'Who provides text and photos, and by when', short: 'Content', affects: ['Timeline'], blocker: false,
    question: 'Will you send the text and photos, or should I write and source them? By when?',
  },
  {
    id: 7, title: 'Design direction', short: 'Design', affects: ['Scope'], blocker: false,
    question: 'Can you share 2-3 websites whose look you like?',
  },
  {
    id: 8, title: 'Who gives final approval', short: 'Approval', affects: ['Timeline'], blocker: false,
    question: 'Who will give the final approval: you, or someone else?',
  },
  {
    id: 9, title: 'Revisions included', short: 'Revisions', affects: ['Price'], blocker: false,
    question: 'How many rounds of changes should the price include: 1, 2 or 3?',
  },
  {
    id: 10, title: 'What counts as "done"', short: 'Done when', affects: ['Scope'], blocker: false,
    question: "When should we call it finished: when it's live, or after a review period?",
  },
  {
    id: 11, title: 'Domain and hosting', short: 'Domain & hosting', affects: ['Price'], blocker: false,
    question: 'Do you already own a website address (domain), or should I buy one? Who pays the yearly hosting?',
  },
  {
    id: 12, title: 'Support after launch', short: 'Support', affects: ['Price'], blocker: false,
    question: 'After launch, do you need help with updates? One-time, or monthly?',
  },
];

export function getItem(id: number): ChecklistItem {
  const item = CHECKLIST.find((c) => c.id === id);
  if (!item) throw new Error(`Unknown checklist item ${id}`);
  return item;
}

const MONTHS = 'jan|january|feb|february|mar|march|apr|april|may|jun|june|jul|july|aug|august|sep|sept|september|oct|october|nov|november|dec|december';
const WEEKDAYS = 'monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|wed|thu|fri|sat|sun';
const DATE_HINT = `\\d|${MONTHS}|${WEEKDAYS}|this|next|end|tomorrow|tonight|today|diwali|christmas|new year`;
// "may" is usually the verb ("customers may call"), so it only counts as a month next to a number
const MONTHS_NOT_MAY = MONTHS.replace('|may|', '|');

/** Word-boundary helper. */
const w = (alts: string) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${alts})(?![\\p{L}\\p{N}])`, 'iu');

/**
 * Keywords suggesting each decision is covered. They must be about the project, not the client's
 * business: "monthly fees" is not support, "final design" is not "done", a "hardware store" is not an
 * online store, "the owner" alone is not an approver. Common words that are often used in other senses
 * ("home bakery", "before ordering") only count with the context that makes them about the decision.
 */
export const COVERAGE: Record<number, RegExp[]> = {
  1: [w('website|web site|web ?page|site|app|apps|web app|mobile app|(?:mobile|web|android|ios)\\s+application|application(?!\\s+form)|landing page|(?:single|one)[\\s-]page|event page|portfolio|catalogue|catalog|(?:online|e-?commerce|web)\\s+(?:store|shop)')],
  2: [w('pages?|screens?|home ?page|about (?:us|page)|contact (?:us|page)|gallery|menu')],
  3: [
    w('forms?|booking|bookings|book|payments?|pay|login|log in|sign in|accounts?|cart|checkout|orders?|ordering|gallery|blog|chat|map|enquiry|enquiries|inquiry|whatsapp|tracking|admin'),
    // things the client's customers do on the site are features: memberships, fees, class timings
    w('memberships?|member\\s+(?:login|area|portal|registration|cards?)|members\\s+(?:can|should|to|must)|for\\s+(?:our\\s+)?members|fees?|subscriptions?|(?:class|batch|course|event|bus)\\s+(?:timings?|schedules?|timetables?)|timetables?|registration\\s+(?:form|page)|register\\s+(?:online|for)|sign\\s?up'),
  ],
  4: [
    w(`${MONTHS_NOT_MAY}|${WEEKDAYS}|deadline|launch|live|weeks?|months?|days?|tomorrow|today`),
    w('\\d{1,2}(?:st|nd|rd|th)?\\s+may|may\\s+\\d{1,2}'),
    w(`(?:by|before|within|until|till)\\s+(?:the\\s+)?(?:${DATE_HINT})`),
    // numeric dates as in the rule engine, so "10-12k", "4-5 pages" and phone numbers do not count
    w('(?:0?[1-9]|[12]\\d|3[01])\\/(?:0?[1-9]|1[0-2])|(?:0?[1-9]|[12]\\d|3[01])([.-])(?:0?[1-9]|1[0-2])\\1(?:\\d{4}|\\d{2})'),
  ],
  5: [/₹/, w('rs|rupees|budget|lakh|lakhs|cost|price|inr'), /\d\s?k\b/i],
  6: [w('content|text|photos?|images?|pictures?|logo|we will send|provide|provided')],
  // "logo" counts under Content (6), which asks who provides or designs it
  // "approves the final design" is about approval, not the design direction
  7: [w('(?<!final\\s)design|colou?rs?|theme|style'), /\b(?:like|similar to)\s+[A-Z][\w.]*/],
  8: [w('approve|approves|approved|approval|final say|decide|decides|will decide|sign off|sign-off')],
  9: [w('revisions?|changes|rounds?|edits|corrections')],
  // "final design", "launch date" and "go live by" are about design or deadline, not what counts as done
  10: [w('handover|hand over|handed over|(?:is|be|considered|counts? as|call it)\\s+(?:done|complete|finished)|done when|finished when|acceptance|testing period|review period')],
  11: [w('domain|hosting|server|website address'), /(?<!(?:like|similar\s+to|reference)\s+(?:the\s+)?[\w.-]*)\w\.(?:com|in|org|net)\b/i],
  12: [
    w('maintenance|maintain|after launch|post[\\s-]launch|technical support|website support|ongoing support|(?:monthly|regular|yearly|annual)\\s+(?:support|updates|maintenance)'),
    w('(?:update|updates|updating)\\s+(?:the\\s+|our\\s+|my\\s+)?(?:site|website|app|products?|content|prices|menu)|(?:keep|keeps)\\s+(?:it|the\\s+site|the\\s+website)\\s+updated'),
  ],
};

/** Phrases that say a decision was explicitly NOT settled: "budget not discussed". */
const NOT_SETTLED = /^\s*(?:is\s+|was\s+)?(?:not\s+(?:discussed|decided|fixed|mentioned|confirmed|sure|known|yet)|unknown|tbd|tbc|to be decided|undecided)/i;

/** True when the quote says something is not decided yet ("Budget not discussed", "TBD"). */
export function saysNotSettled(quote: string): boolean {
  return /\b(?:not\s+(?:yet\s+)?(?:discussed|decided|fixed|confirmed|known|sure|finali[sz]ed)|tbd|tbc|to be (?:decided|confirmed)|undecided)\b/i.test(quote);
}

/** The first keyword of the item found in the client's text (outside a "not discussed" phrase), or null. */
export function coveringKeyword(itemId: number, text: string): string | null {
  for (const re of COVERAGE[itemId] ?? []) {
    const global = new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g');
    for (const m of text.matchAll(global)) {
      const after = text.slice(m.index + m[0].length, m.index + m[0].length + 30);
      if (NOT_SETTLED.test(after)) continue;
      return m[0];
    }
  }
  return null;
}

/** True when one of the item's keywords appears in the client's text (outside a "not discussed" phrase). */
export function isCovered(itemId: number, text: string): boolean {
  return coveringKeyword(itemId, text) !== null;
}

/** The client has no logo yet, or wants one made ("We don't have a logo yet", "need a new logo"). */
const LOGO_NEEDED_RE =
  /(?:(?:don'?t|do\s+not|dont|doesn'?t|does\s+not)\s+have\s+(?:a\s+|any\s+)?logo|(?:no|without\s+(?:a\s+)?)\s*logo|need\s+(?:a\s+)?(?:new\s+)?logo|(?:design|create|make)\s+(?:a\s+|our\s+|the\s+|my\s+)?(?:new\s+)?logo|logo\s+(?:design|needed|required|is\s+not\s+ready))(?![\p{L}])/iu;

/**
 * Question for a decision the client mentioned but did not settle. Usually the item's own question;
 * a few keywords get a more specific one ("We don't have a logo yet").
 */
export function mentionedQuestion(itemId: number, text: string): string {
  if (itemId === 6 && LOGO_NEEDED_RE.test(text)) return 'Who will design the logo, and is it part of this project?';
  return getItem(itemId).question;
}

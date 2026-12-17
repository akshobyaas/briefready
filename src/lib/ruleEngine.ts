/**
 * Rule engine: finds Confirmed / Unclear / Excluded points in the client's text with no AI at all.
 * Pure functions only. Every point's quote is an exact slice of the client's text.
 */

import { getItem } from './checklist';
import { dropStatement, findDrops, laterTail, type Drop, type Thing } from './drops';
import { negationAfter, negationBefore, isNegationWord } from './negation';
import { fixTypos } from './typos';
import { cap, splitClauses, splitSentences, wordCount, type Piece } from './text';
import type { DecisionRef, Label, Point } from './types';
import { PROJECT_SIZE_WORDS, findVagueMatches, type VagueMatch } from './vagueWords';

type Kind =
  | 'project' | 'pages' | 'feature' | 'deadline' | 'event' | 'budget' | 'content'
  | 'approval' | 'revisions' | 'domain' | 'design' | 'support' | 'language';

interface Raw {
  kind: Kind;
  decision: DecisionRef;
  start: number;
  end: number;
  statement: string;
  /** Short name of the thing, used for "No ..." and "maybe" statements. */
  name?: string;
  /** Feature family, used to spot contradictions (login said both yes and no). */
  family?: string;
  clause: Piece;
  /** Dates: the client's words make it the go-live date ("ready by", "before"). */
  strong?: boolean;
  /** What the client's business is, not what is being built. */
  business?: boolean;
  fixed?: { label: Label; reason?: string; question?: string };
}

export interface RuleResult {
  points: Point[];
  /** Sentences that looked like instructions to the tool; they are not analysed. */
  ignored: string[];
}

// ---------------------------------------------------------------------------
// Patterns

const wb = (src: string, flags = 'giu') => new RegExp(`(?<![\\p{L}\\p{N}])(?:${src})(?![\\p{L}\\p{N}])`, flags);

const MONTHS = 'january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept|sep|oct|nov|dec';
const WEEKDAYS = 'monday|tuesday|wednesday|thursday|friday|saturday|sunday';
const NUM_WORDS = 'one|two|three|four|five|six|seven|eight|nine|ten';

const INJECTION_RE = /\b(?:ignore|disregard|forget)\b.{0,40}\b(?:instructions?|prompts?|rules)\b|\bmark\s+(?:everything|all|it all)\b|\byou are now\b|\bsystem prompt\b|\bact as an?\b/i;

const PROJECT_RE = wb(
  `(?:(online|e-?commerce|mobile|web|android|ios|business|personal|portfolio|wordpress|shopify|new)\\s+)?(landing page|(?:single|one)[\\s-]page(?:(?:\\s+[\\p{L}]+)?\\s+(?:website|site))?|event\\s+page|website|web site|web\\s?page|web app|application(?!\\s+form)|app|site|portfolio|catalogue|catalog|store|shop)`,
);
const PURPOSE_STOP = new Set([
  'with', 'by', 'before', 'on', 'in', 'within', 'that', 'which', 'so', 'but', 'where', 'also', 'please', 'to',
  'should', 'will', 'must', 'is', 'are', 'asap', 'who', 'we', 'i', 'it', 'and', 'or', 'because', 'like',
]);
const PURPOSE_KEEP_AND = /^(?:android|ios)$/i;

const PAGE_COUNT_RE = wb(`(\\d+\\s*(?:-|–|to)\\s*\\d+|\\d+|${NUM_WORDS}|single)[\\s-]*(?:pages?(?:r)?|screens?)`);
const PAGE_RANGE_RE = /\d\s*(?:-|–|to)\s*\d/;
const PAGE_NAME = 'home\\s?page|home|about\\s+us|about|services|gallery|contact\\s+us|contact|menu|blog|portfolio|pricing|faqs?|team|products|testimonials|photos|careers|reviews|locations?';
const PAGE_SEP = '\\s*,\\s*(?:and\\s+)?|\\s+and\\s+|\\s*&\\s*|\\s*\\/\\s*';
const PAGE_RUN_RE = wb(`(?:${PAGE_NAME})(?:(?:${PAGE_SEP})(?:${PAGE_NAME}))*`);
const PAGE_SEP_RE = new RegExp(PAGE_SEP, 'i');
const UNAMBIGUOUS_PAGES = new Set(['menu', 'gallery', 'blog', 'faq', 'faqs', 'pricing', 'testimonials']);

/** Ways to pay online: "pay by UPI and cards", "UPI / card payments". */
const PAY_METHOD = '(?:upi|cards?|credit\\s+cards?|debit\\s+cards?|net\\s?banking|gpay|google\\s+pay|phonepe|paytm|razorpay|wallets?)';

interface FeatureDef {
  re: string;
  name: (m: string) => string;
  /** Same family in one message, both wanted and not wanted: a contradiction to ask about. */
  family?: string;
  /** What the feature is, however it is worded: "reserve a table" and "booking" are both "booking". */
  key?: string;
  /** Looser words for it, read only when the client takes something out ("skip the insta thing"). */
  alias?: string;
  /** Not a feature inside a clause about who sends the content ("we will send photos of our products"). */
  notInContent?: boolean;
}
const FEATURES: FeatureDef[] = [
  { re: 'whatsapp\\s+(?:me|us)\\s+to\\s+(?:book|order|enquire)', name: (m) => (/order/i.test(m) ? 'Orders' : /enquire/i.test(m) ? 'Enquiries' : 'Booking') + ' via WhatsApp', key: 'whatsapp' },
  {
    re: 'whatsapp\\s+(?:pe|par|se|on|for)\\s+(?:hi\\s+)?(?:orders?|bookings?)|(?:orders?|book(?:ings?)?)\\s+(?:(?:only|just)\\s+)?(?:on|via|through|by|over)\\s+whatsapp',
    name: (m) => (/order/i.test(m) ? 'Orders' : 'Booking') + ' via WhatsApp', key: 'whatsapp',
  },
  { re: 'fill(?:s|ing)?\\s+(?:in\\s+|up\\s+|out\\s+)?(?:an?\\s+|the\\s+)?form', name: () => 'Form to fill in', key: 'contact form' },
  { re: 'whatsapp\\s+(?:button|chat|link|icon)', name: () => 'WhatsApp button', key: 'whatsapp' },
  { re: '(?:contact|enquiry|inquiry|booking|order|feedback|registration|sign[\\s-]?up|admission|application)\\s+form', name: (m) => cap(m) },
  { re: 'whatsapp\\s+(?:me|us)', name: () => 'Contact via WhatsApp', key: 'whatsapp' },
  { re: 'pay\\s+(?:the\\s+|their\\s+)?(?:monthly\\s+|membership\\s+|class\\s+|course\\s+|school\\s+)?fees?(?:\\s+online)?|(?:fee|fees)\\s+payments?|online\\s+fee\\s+payments?', name: () => 'Online fee payment', family: 'payments' },
  { re: 'members?(?:hip)?\\s+(?:login|area|portal|plans?|cards?)|memberships?', name: () => 'Membership', family: 'login' },
  { re: '(?:class|batch|course)\\s+(?:timings?|schedules?|timetables?)|timetable', name: (m) => cap(m) },
  {
    re: '(?:table|room|class|appointment|slot|trial|demo)\\s+bookings?|(?:book|reserve)\\s+(?:(?!(?:and|or|for|on|in|at|to|with|from|by|via|online|so|then|we|they|it)\\s)[\\p{L}]+\\s+){0,3}?(?:table|room|class|slot|appointment|session|consultation|seat)s?(?:\\s+online)?|(?:free\\s+)?trial\\s+(?:class|session)(?:es|s)?',
    name: (m) => cap(m),
    key: 'booking',
  },
  {
    re: 'pick(?:[\\s-]?ups?)?\\s*(?:and|&|n|or|\\/|\\+|-)\\s*drop(?:ping|s)?(?:[\\s-]?offs?)?(?:\\s+(?:option|service|facility))?',
    name: () => 'Pickup and drop', key: 'pickup', alias: 'pick[\\s-]?ups?|drop[\\s-]?offs?',
  },
  { re: 'cash\\s+on\\s+delivery|cod', name: () => 'Cash on delivery', family: 'cod' },
  {
    re: `pay\\s+(?:by|via|through|using|with)\\s+${PAY_METHOD}(?:\\s*(?:,|and|or|&|\\/)\\s*${PAY_METHOD})*|${PAY_METHOD}(?:\\s*(?:,|and|or|&|\\/)\\s*${PAY_METHOD})*\\s+payments?`,
    name: () => 'Online payments',
    family: 'payments',
  },
  { re: 'online\\s+payments?|payment\\s+gateway|pay\\s+online|payments?|(?:only\\s+)?(?:upi|gpay|phonepe|razorpay)', name: () => 'Online payments', family: 'payments' },
  { re: 'regist(?:er|ration)\\s+online|online\\s+registrations?|register\\s+for', name: () => 'Online registration', key: 'registration' },
  { re: 'customer\\s+(?:login|accounts?)|log\\s?in|sign\\s?in|sign\\s?up|accounts?|register', name: () => 'Customer login / accounts', family: 'login' },
  { re: 'shopping\\s+cart|cart|checkout', name: () => 'Shopping cart', key: 'cart' },
  { re: 'delivery\\s+tracking|order\\s+tracking|track\\s+(?:the\\s+|their\\s+)?(?:orders?|deliver(?:y|ies))', name: (m) => cap(m), key: 'tracking', alias: 'tracking' },
  { re: 'admin\\s+(?:panel|dashboard)|dashboard', name: () => 'Admin panel' },
  { re: 'buy\\s+online|online\\s+buying|online\\s+shopping|purchase\\s+online|sell\\s+online|online\\s+sales', name: () => 'Online buying', family: 'buying' },
  { re: 'online\\s+orders?|online\\s+ordering|order\\s+online|ordering|(?<!in\\s)orders?', name: () => 'Online orders', family: 'buying' },
  { re: 'enquiry|enquiries|inquiry|inquiries', name: () => 'Customers can send an enquiry' },
  { re: 'bookings?|appointments?|(?<!(?<![\\p{L}])(?:an?|the|this|our|each|every|search|read|of|library|new)\\s)book(?!\\s+(?:stores?|shops?|stalls?))|reserve|reserving|reservations?', name: () => 'Booking', key: 'booking' },
  // "photos of our studio" is a gallery; in a content clause ("we will send photos of our products") it is not
  { re: '(?:photo\\s+)?gallery|(?:photos?|pictures?|images?)\\s+of\\s+(?:our|my|the)\\s+[\\p{L}]+', name: () => 'Gallery', notInContent: true, key: 'gallery' },
  { re: 'blog', name: () => 'Blog' },
  { re: 'live\\s+chat|chat', name: () => 'Chat' },
  { re: '(?:google|location|venue|route)\\s+maps?|maps?', name: () => 'Map', key: 'map', alias: 'location|directions' },
  // only with a word for the part of the site: "we have an instagram page" is not a feature
  {
    re: '(?:insta(?:gram)?|ig)\\s+(?:feed|posts?|reels?|photos?|gallery|grid|integration|widget|section)',
    name: () => 'Instagram feed', key: 'instagram', alias: 'insta(?:gram)?|ig',
  },
  { re: 'wish\\s?list|favou?rites\\s+list', name: () => 'Wishlist', key: 'wishlist' },
  { re: '(?:events?\\s+|booking\\s+)?calendar', name: (m) => cap(m), key: 'calendar' },
  { re: 'donat(?:e|ions?)\\s+(?:button|form|page|option|online)|online\\s+donations?|donate', name: () => 'Donations', key: 'donate' },
  { re: 'rsvps?(?:\\s+form)?', name: (m) => (/form/i.test(m) ? 'RSVP form' : 'RSVP'), key: 'rsvp' },
  { re: '(?:customer\\s+|client\\s+|google\\s+)?(?:reviews|testimonials)\\s+section|customer\\s+reviews', name: () => 'Customer reviews', key: 'reviews', alias: 'reviews|testimonials' },
  { re: 'coupons?(?:\\s+codes?)?|discount\\s+codes?', name: () => 'Coupon codes', key: 'coupons' },
  { re: 'products?\\s+list(?:ing)?|product\\s+catalog(?:ue)?', name: () => 'Product list' },
  { re: 'search', name: () => 'Search' },
  { re: 'newsletter', name: () => 'Newsletter' },
];
const FEATURE_RES = FEATURES.map((f) => ({ ...f, rx: wb(f.re), anyRx: wb(f.alias ? `${f.re}|${f.alias}` : f.re) }));

/** The features a quote names, as comparable keys: "Login wala kuch nahi chahiye" -> ["login"], "reserve a table" -> ["booking"]. */
export function featureKeys(quote: string): string[] {
  const text = fixTypos(quote).text;
  const found = FEATURE_RES.flatMap((def) =>
    [...text.matchAll(new RegExp(def.anyRx.source, 'giu'))].map((m) => ({ start: m.index, end: m.index + m[0].length, key: def.key ?? def.family ?? def.name(m[0]).toLowerCase() })),
  );
  // the longest wording wins: "instagram photos of our cafe" is not also a gallery
  found.sort((a, b) => b.end - b.start - (a.end - a.start));
  const kept: typeof found = [];
  for (const f of found) if (!kept.some((k) => overlaps(k, f))) kept.push(f);
  return [...new Set(kept.map((f) => f.key))];
}

const KEEP_CASE_RE = /^(?:Instagram|WhatsApp|Google|[A-Z]{2,}|[A-Z][a-z]+[A-Z])/;
const lowerName = (n: string) => (KEEP_CASE_RE.test(n) ? n : lowerFirst(n));
/** Names that take no "the": "Do you want chat / online payments / booking ...", but "the 3d room viewer". */
const NO_THE_RE = /(?:s|ing|chat|login|delivery|registration|search|support|access|integration|payment|cod|upi|rsvp|seo|on delivery|via whatsapp)$/i;

/** "Do you want the Instagram feed and the blog in the first version?" */
export function featureQuestion(names: string[]): string {
  const items = [...new Set(names)].map((n) => (!NO_THE_RE.test(n) && !/^the\s/i.test(n) ? `the ${lowerName(n)}` : lowerName(n)));
  const list = items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}` : items[0];
  return `Do you want ${list} in the first version?`;
}

/** Short names of the features a quote mentions ("maybe instagram feed" -> ["Instagram feed"]). */
export function featureNames(quote: string): string[] {
  const text = fixTypos(quote).text;
  return featureSpans(text, { text, start: 0, end: text.length }).sort((a, b) => a.start - b.start).map((f) => f.def.name(text.slice(f.start, f.end)));
}
const FEATURE_EXTEND_RE = /^\s+(?:should|will|must|to|that|which)\b/i;

/** What may follow a day with no month: the end, punctuation or a joining word, never a noun ("5th floor"). */
const DAY_END = '\\s*(?:$|[.,;:!?()\\n-]|(?:and|so|or|but|if|please|pls|at|latest|itself|only|max|because|coz|cos|since|as|when|for|with|we|i|it|this|next|of|tak|ko|se|morning|evening|night)(?![\\p{L}]))';
const DATE_SRC = [
  `\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?(?:${MONTHS})\\.?(?:\\s+\\d{4})?`,
  `(?:${MONTHS})\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?(?:,?\\s+\\d{4})?`,
  // numeric dates: day/month ("10/01") or a full date with a year ("15.12.2026", "10-12-2026");
  // "1.5", "4-5" and "2.0" are amounts, ranges and versions, not dates
  `(?:0?[1-9]|[12]\\d|3[01])\\/(?:0?[1-9]|1[0-2])(?:\\/(?:\\d{4}|\\d{2}))?(?!\\s*(?:k|lakhs?|pages?)(?![\\p{L}]))`,
  `(?:0?[1-9]|[12]\\d|3[01])([.-])(?:0?[1-9]|1[0-2])\\1(?:\\d{4}|\\d{2})`,
  `(?:this|next|coming)\\s+(?:${WEEKDAYS}|week|weekend|month)`,
  `end\\s+of\\s+(?:the\\s+|this\\s+|next\\s+)?(?:week|month|${MONTHS})`,
  `(?:mid|early|late|(?:beginning|start|middle|(?:first|second|third|last)\\s+week)\\s+of)[\\s-]+(?:${MONTHS})`,
  // a day with no month: "by 15th", "on or before the 10th", "before 5th of next month"; not "on 5th floor"
  `(?<=(?:by|before|until|till|on|latest)\\s+(?:the\\s+)?)(?:0?[1-9]|[12]\\d|3[01])(?:st|nd|rd|th)(?:\\s+(?:of\\s+)?(?:this|next)\\s+month)?(?=${DAY_END})`,
  `(?:0?[1-9]|[12]\\d|3[01])(?:st|nd|rd|th)(?=\\s+(?:tak|se\\s+pehle|olage|ke\\s+pehle)(?![\\p{L}]))`,
  // a bare number only right after words about being ready: "live by 15"
  `(?<=(?:ready|live|done|up|online|launch(?:ed)?|finish(?:ed)?|completed?|deliver(?:ed)?|deadline|needed|it)\\s+(?:by|before|on)\\s+(?:the\\s+)?)(?:0?[1-9]|[12]\\d|3[01])(?=${DAY_END})`,
  `tomorrow|today|tonight`,
  `(?:in|within)\\s+(?:\\d+|${NUM_WORDS}|a|a\\s+few|few|a\\s+couple\\s+of)\\s+(?:days?|weeks?|months?)`,
  // "make it 3 weeks", "6 weeks is fine"
  `(?<=(?:make\\s+it|takes?|give\\s+(?:you|u))\\s+)(?:\\d+|${NUM_WORDS})\\s+(?:days?|weeks?|months?)`,
  `(?:\\d+|${NUM_WORDS})\\s+(?:days?|weeks?|months?)(?=\\s+(?:(?:is|are)\\s+)?(?:fine|ok|okay|enough|max|maximum|theek|thik|chalega|saaku)(?![\\p{L}]))`,
  `(?:by|before|until|till|in)\\s+(?:${MONTHS})`,
  `(?:by|before|until|till|on)\\s+(?:${WEEKDAYS})`,
].join('|');
const DATE_RE = wb(DATE_SRC);
const DONE_WORDS = "go[\\s-]live|be\\s+live|live|launch(?:ed)?|ready|done|up|online|deliver(?:ed)?|completed?|finish(?:ed)?|deadline(?:\\s+is)?|due|needed|need\\s+it|need|want\\s+it|wanted";
const DEADLINE_PREFIX_RE = new RegExp(`(?:(?<![\\p{L}])(?:${DONE_WORDS})\\s+)?(?:(?<![\\p{L}])(?:on\\s+or\\s+before|latest\\s+by|by|before|on|until|till)\\s+(?:the\\s+)?)?$`, 'iu');
/** "i'll send the photos by monday", "will send tomorrow": when the client sends something, not when the site is due. */
const CLIENT_SENDS_RE = /(?<![\p{L}])(?:(?:will|['’]ll|shall|can|going\s+to)\s+(?:send|share|give|provide|mail|email|forward|upload)|sends|sending|bhej\p{L}*)(?![\p{L}])/iu;
/** "new batch starts 10 feb", "we open on 5 May": something that happens then. */
const HAPPENS_RE = wb('starts?|starting|begins?|beginning|commenc(?:es?|ing)|opens?|getting\\s+married|marriage|anniversary|birthday|inaugurat\\p{L}*');
const EVENT_RE = wb('event|wedding|opening|inauguration|sale|festival|fest|exhibition|party|meeting|agm|expo|trip|function|conference|workshop|seminar|concert|annual\\s+day|sports\\s+day|day\\s+celebrations?|celebration|reunion|ceremony|competition|tournament|marathon|admissions?(?!\\s+(?:forms?|pages?|enquir\\p{L}*))');
/** "for our shop opening" after a date: up to 3 words, ending in an event word (checked with EVENT_RE). */
const DEADLINE_FOR_EVENT_RE = /^\s+for\s+(?:(?:our|my|the|his|her|their|a|an)\s+)?(?:[\p{L}'’-]+\s+){0,2}[\p{L}'’-]+/iu;
const SHORT_DEADLINE_RE = new RegExp(
  `\\b(?:today|tonight|tomorrow|this\\s+(?:week|weekend|${WEEKDAYS})|next\\s+(?:${WEEKDAYS})|(?:by|on|before)\\s+(?:${WEEKDAYS})|in\\s+(?:\\d|a|one|two|three|few|a\\s+few)\\s+days?|in\\s+(?:a|one|1)\\s+week)\\b`,
  'i',
);

const UNIT = 'k|lakhs?|hazaa?r|hajaa?r|thousand|saa?vira';
const MONEY = `(?:₹|(?<![\\p{L}])rs\\.?|(?<![\\p{L}])inr)`;
const AMOUNT_RE = new RegExp(
  [
    // "between 60k and 80k", "60k to 80k", "₹60,000 - ₹80,000": one range
    `(?<=(?<![\\p{L}])between\\s+)(?:${MONEY}\\s?)?\\d[\\d,]*(?:\\.\\d+)?\\s?(?:${UNIT})?\\s+(?:and|to)\\s+(?:${MONEY}\\s?)?\\d[\\d,]*(?:\\.\\d+)?(?:\\s?(?:${UNIT})(?![\\p{L}])|(?![\\d\\p{L}]))`,
    `(?<![\\p{L}\\p{N}])(?:${MONEY}\\s?)?\\d[\\d,]*(?:\\.\\d+)?\\s?(?:${UNIT})?\\s?(?:-|–|to)\\s?(?:${MONEY}\\s?)?\\d[\\d,]*(?:\\.\\d+)?\\s?(?:${UNIT})(?![\\p{L}])`,
    `(?:₹|(?<![\\p{L}])rs\\.?|(?<![\\p{L}])inr)\\s?\\d[\\d,]*(?:\\.\\d+)?(?:\\s?(?:k|lakhs?)(?![\\p{L}]))?(?:\\s?-\\s?(?:₹|rs\\.?)?\\s?\\d[\\d,]*(?:\\s?(?:k|lakhs?)(?![\\p{L}]))?)?`,
    `(?<![\\p{L}\\p{N}])\\d[\\d,]*(?:\\.\\d+)?(?:\\s?-\\s?\\d[\\d,]*(?:\\.\\d+)?)?\\s?(?:${UNIT}|rupees|rs\\.?|inr|\\/-)(?![\\p{L}])`,
    // a plain figure right after the budget word: "budget is 25000", "Budget is fixed at 40,000"
    `(?<=(?<![\\p{L}])(?:budget|cost|price|pay|spend)(?![\\p{L}])[^.\\n\\d]{0,25})(?!20\\d\\d(?!\\d))\\d{1,3}(?:,\\d{2,3})+(?![\\d,])|(?<=(?<![\\p{L}])(?:budget|cost|price|pay|spend)(?![\\p{L}])[^.\\n\\d]{0,25})(?!20\\d\\d(?!\\d))\\d{4,7}(?!\\d)`,
    // ... or right before it: "25,000 is my budget", "make it 25,000 budget"
    `(?<![\\d,.])(?!20\\d\\d(?!\\d))(?:\\d{1,3}(?:,\\d{2,3})+|\\d{4,7})(?=\\s+(?:(?:is|as)\\s+)?(?:(?:my|our|the|total|max)\\s+)*budget(?![\\p{L}]))`,
  ].join('|'),
  'giu',
);
const BUDGET_WORD_RE = /(?<![\p{L}])(?:budget|cost|price|pay|spend|quote)(?![\p{L}])/iu;

const CONTENT_RE = /\b(?:(?:we|i|they|he|she|client|the client|(?:my|our|his|her|their)\s+[a-z]+|[A-Z][a-z]+)\s+(?:will|shall|can|would|'ll|’ll)|(?:we|i|they|he|she)['’]ll)\s+(?:send|provide|give|share|write|supply|handle|take|shoot|click|prepare|arrange|do)\s+(?:[\w'’-]+\s+){0,4}?(?:text|texts|content|photos?|images?|pictures?|logo|details|copy|information|info|material|materials|everything|videos?|menu|prices|product\s+list)\b|\b(?:text|content|photos?|images?|logo)\b.{0,30}\b(?:provided|sent|given|supplied)\s+by\b|\b(?:text|content|photos?|images?|pictures?|logo|details)\s+(?:main|mai|mein|hum|ham)\s+(?:bhej|de|send|provide)\w*|\b(?:you|u)\s+(?:(?:can|could|should|will|please|pls|have\s+to)\s+)?(?:write|prepare|provide|handle|arrange|source|create|do)\s+(?:[\w'’-]+\s+){0,3}?(?:text|texts|content|copy|photos?|images?|pictures?)\b|\b(?:my|our|his|her)\s+[a-z]+\s+(?:sends|gives|writes|provides|handles|takes|shares)\s+(?:[\w'’-]+\s+){0,3}?(?:text|content|photos?|images?|pictures?|logo|copy|details)\b|\b(?:text|content|photos?|images?|pictures?|logo)\s+(?:is|are)\s+(?:already\s+|all\s+)?(?:ready|available|done)\b/i;
// someone keeps the site up to date after launch: needs something that is maintained, not "handle product photos"
const MAINTAIN_RE =
  /\b[\p{L}]+\s+(?:will|would|can|'ll|’ll)\s+(?:update|manage|maintain|handle|edit)\s+(?:the\s+|our\s+|my\s+|all\s+)?(?:site|website|app|products?|stock|inventory|prices|menu|listings?|catalogue|catalog|content|blog|orders)(?!\s+(?:photos?|pictures?|images?|shoots?|descriptions?))\b/iu;
const SUPPORT_RE = wb('(?:monthly|yearly|annual|ongoing)\\s+(?:support|maintenance|updates)|(?:support|maintenance)\\s+for\\s+\\d+\\s+months?');
const APPROVAL_RE = wb(
  'approves?|approved\\s+by|approval|final\\s+(?:say|call|decision|ok|okay|nod)|signs?\\s+off|sign-off|will\\s+decide|decides|finali[sz]es' +
    // "I decide everything", "we both decide"
    '|(?<=(?<![\\p{L}])(?:i|we|they)\\s+(?:both\\s+|only\\s+|alone\\s+|myself\\s+)?)decide(?=\\s*(?:$|[.,;!]|everything|it|all|myself))' +
    // "I'll decide everything", "I will finalise it myself"; not "I'll finalise the colours"
    "|(?:(?:will|shall)\\s+|['’]ll\\s+)(?:decide|finali[sz]e)(?=\\s*(?:$|[.,;!]|everything|it|all|myself))",
);
const REVISIONS_RE = wb(`(?:revisions?|changes?|edits?)\\s+(?:(?:max|maximum|only|upto|up\\s+to)\\s+)?(?:\\d|${NUM_WORDS})\\s+(?:times?|rounds?)|(?:\\d+|${NUM_WORDS}|unlimited)\\s+(?:(?:rounds?\\s+of|times?|baar|sala|free)\\s+)?(?:revisions?|changes?|edits?|corrections?)|(?:\\d+|${NUM_WORDS})\\s+rounds?`);
const DOMAIN_RE = wb('(?:we|i)\\s+(?:already\\s+)?(?:have|own|bought)\\s+(?:a\\s+|the\\s+|our\\s+)?(?:domain(?:\\s+(?:name\\s+)?[\\w-]+\\.(?:co\\.in|com|in|org|net))?|website\\s+address|hosting)|[\\w-]+\\.(?:co\\.in|com|in|org|net)');
const COLOURS = 'red|blue|green|yellow|orange|purple|pink|black|white|gold|golden|grey|gray|brown|maroon|navy|teal|beige|cream';
const SHADE = 'dark|light|navy|sky|royal|deep|bright|pastel|olive|off|neon|warm|cool|soft|muted|earthy|pale|rich|neutral';
const ONE_COLOUR = `(?:(?:${SHADE})\\s+){0,2}(?:${COLOURS})`;
const COLOUR_LIST = `${ONE_COLOUR}(?:(?:\\s*,\\s*(?:and\\s+)?|\\s+and\\s+|\\s*&\\s*)${ONE_COLOUR})*(?:\\s+(?:colou?rs?|theme|shades?|tones?|combination|scheme))?`;
/** A sentence that only names colours: "White and green.", "Mostly navy blue and white please." */
const COLOURS_ONLY_RE = new RegExp(
  `^(?:(?:mostly|mainly|use|in|with|(?:we|i)\\s+(?:like|want|prefer)|prefer|go\\s+with|something\\s+in)\\s+)*(${COLOUR_LIST})(?:\\s+(?:please|only|mostly))?[\\s.!]*$`,
  'iu',
);
/** A web address, also with newer endings ("cult.fit"). Only read as one after "like" or "similar to". */
const SITE = '(?!(?:this|that|it|these|those)\\.)(?:www\\.)?[\\p{L}\\d-]{2,}(?:\\.[a-z]{2,10}){1,2}';
/** Words that cannot start the name of a site: "like a booking website", "like our old site", "like to have". */
const NOT_A_NAME =
  "(?!(?:an?|the|this|that|it|these|those|our|my|your|his|her|their|old|new|online|simple|small|business|booking|shopping|e-?commerce|to|we|i|you|they|he|she|there|what|how|when|if|in|on|for|and|or|so|all|any|some|other|others|normal|regular|any|most|me|us|people|something|anything|everything|having|one|same|above|below|before|last|next)(?![\\p{L}'’-]))";
const NAME_WORD = "(?!(?:website|web|site|app|page|but|with|and|for|in|so|which|that|look|style|please|is|are|was|has|have|if|because)(?![\\p{L}]))[\\p{L}\\d][\\p{L}\\d'’&.-]*";
/** A named site: "the Nike", "Urban Company", "blue tokai". */
const NAMED_SITE = `(?:the\\s+)?${NOT_A_NAME}${NAME_WORD}(?:\\s+${NAME_WORD}){0,3}`;
const SITE_WORD = "(?:['’]s)?\\s+(?:website|web\\s+site|site|app|page|one)";
const LOOK = '(?:look|looks|feel|design|style|theme|layout|vibe|colou?rs?)';
const LOOKS =
  `(?:(?:should|must|can|it|to|the|and|is|be)\\s+)*${LOOK}(?:\\s+and\\s+feel)?(?:\\s+(?:should\\s+be|can\\s+be|is|be))?`;
const SOMETHING = "something(?:(?:\\s+|\\s*,\\s*)(?!like|similar)[\\p{L}-]+){0,4}?\\s*,?";
/** "like" for a comparison, never the verb ("we like", "would like"). */
const LIKE_WORD = "(?:(?<!(?:would|should|will|['’]d|i|we|you|they|he|she|also|really|don['’]?t|not|people|customers|do)\\s+)like|similar\\s+to|inspired\\s+by)";
const LIKE = `(?:(?:exactly|just|more|very|a\\s+bit|quite)\\s+)?${LIKE_WORD}`;
const REF_COLOURS = `(?:(?:\\s*,\\s*|\\s+)(?:(?:but|in|with|mostly)\\s+)*${COLOUR_LIST}(?![\\p{L}]))?`;
/**
 * A reference for the look: "something like the cult.fit website, white and green", "like blue tokai
 * website", "should look like Nike", "reference - nykaa fashion", "Haldiram jaisi website", "design airbnb
 * tara irli". "A website like Amazon" compares what to build: that is a vague phrase (vagueWords.ts).
 */
const DESIGN_REF_RE = new RegExp(
  `(?<![\\p{L}\\p{N}])(?:` +
    [
      `(?:(?:${LOOKS}|${SOMETHING})\\s+)?${LIKE}\\s+(?:the\\s+)?${SITE}(?:${SITE_WORD})?`,
      `(?:(?:${LOOKS}|${SOMETHING})\\s+)?${LIKE}\\s+${NAMED_SITE}${SITE_WORD}`,
      `${LOOKS}\\s+${LIKE}\\s+${NAMED_SITE}(?=\\s*(?:$|[.,;!?\\n]|(?:but|with|and|please)(?![\\p{L}])))`,
      `(?:the\\s+)?same\\s+${LOOK}(?:\\s+and\\s+feel)?\\s+(?:as|like|of)\\s+(?:${SITE}|${NAMED_SITE})(?:${SITE_WORD})?`,
      `(?:design\\s+|style\\s+)?references?(?:\\s+(?:site|website|is))*\\s*(?:[-–:]\\s*)?(?:${SITE}|${NAMED_SITE})(?=\\s*(?:$|[.,;!?\\n]|(?:but|with|and|please|website|site)(?![\\p{L}])))`,
      `(?:(?:${LOOK})\\s+)?${NOT_A_NAME}(?!(?:${LOOK})\\s)${NAME_WORD}(?:\\s+(?:ke|ki)|\\s+${NAME_WORD})?\\s+(?:jais[aei]|th?ara)(?![\\p{L}])(?:\\s+(?:website|site|design|irli|irbeku|beku|chahiye|look(?:\\s+mein)?))*`,
    ].join('|') +
    `)(?![\\p{L}\\p{N}])${REF_COLOURS}`,
  'giu',
);
const DESIGN_RE = wb(
  // "warm brown colours", "red and white theme", "Colours: green and earthy brown", "colours pink and gold"
  `${ONE_COLOUR}(?:(?:\\s*,\\s*(?:and\\s+)?|\\s+and\\s+|\\s*&\\s*)${ONE_COLOUR})*\\s+(?:colou?rs?|theme|colou?r\\s+scheme|shades?|tones?|palette)|(?:colou?rs?|theme|brand\\s+colou?rs?)\\s*(?:(?:is|are|:|-|should\\s+be|can\\s+be|will\\s+be|in)\\s*)?${ONE_COLOUR}(?:(?:\\s*,\\s*(?:and\\s+)?|\\s+and\\s+|\\s*&\\s*)${ONE_COLOUR})*|(?:dark|light|pastel|minimal|minimalist)\\s+(?:theme|mode|design|style|look|colou?rs?)`,
);

/** The whole quote only names a site or style to look like ("like X website", "similar look to X"): design, never what to build. */
export function isStyleReference(quote: string): boolean {
  const q = quote.trim().replace(/[\s.,;:!?]+$/, '');
  const lead = /^(?:(?:i|we)\s+)?(?:(?:want|need|prefer|would\s+like|love)\s+)?(?:(?:it|the|a|an|my|our|very|same|similar|should|must|to|be|something|design|look|looks|style|feel|theme|website|site|page|and)[\s:,-]+)*/i.exec(q)![0];
  const rest = q.slice(lead.length);
  if (/(?<![\p{L}])for\s+(?:my|our|the|a|an)(?![\p{L}])/iu.test(q)) return false;
  return /^(?:(?:exactly|just|more|very|a\s+bit|quite)\s+)?(?:like|similar\s+to|to|as|same\s+as|inspired\s+by|references?)(?![\p{L}])/iu.test(rest) || matchesIn(q, { text: q, start: 0, end: q.length }, DESIGN_REF_RE).some((m) => m.end - m.start >= q.length - 3);
}

// ---------------------------------------------------------------------------
// What the business is

const BUSINESS_NOUN_RE = wb(
  'business|company|firm|agency|shop|store|caf[eé]|restaurant|hotel|homestay|resort|bakery|clinic|hospital|school|college|academy|institute|cent(?:re|er)|coaching|classes|studio|salon|parlou?r|spa|gym|boutique|ngo|trust|foundation|charity|startup|services?|dealership|garage|farm|nursery|pharmacy|laundry|kitchen|catering|bar|pub|club|factory|workshop|dukaan|dukan|angadi',
);
const BIZ_START_RES = [
  // "We are opening", "i run", "my wife owns"
  /(?<![\p{L}])(?:i|we|my\s+[\p{L}]+)(?:\s+am|\s+are|\s+is|['’](?:m|re))?\s+(?:(?:just|also|currently|about\s+to|planning\s+to|going\s+to)\s+)?(?:run|runs|running|own|owns|manage|opening|open|opened|starting|start|started|launching|setting\s+up)\s+(?:up\s+)?(?=(?:an?|our|my)\s)/iu,
  // "We're a small NGO", "I'm a wedding photographer"
  /(?<![\p{L}])(?:we\s+are|we['’]?re|i\s+am|i['’]?m)\s+(?=(?:an?|the)\s)/iu,
  // "meri mithai ki dukaan hai", "namma homestay ide"
  /(?<![\p{L}])(?:meri|mera|mere|hamari|hamara|hamare|namma|nanna)\s+(?=(?:[\p{L}]+\s+){1,4}(?:hai|hain|ide|idhe)(?![\p{L}]))/iu,
  // "Dr Meena here, physiotherapy clinic in Mysore"
  /(?<![\p{L}])here\s*[,.-]\s*/iu,
  // "for our boutique Rangoli Threads"
  /(?<![\p{L}])(?:for|of)\s+(?=(?:our|my)\s)/iu,
];
const BIZ_STOP_RE =
  /^(?:and|so|but|with|need|needs|want|wants|where|that|which|who|because|coz|since|as|now|looking|we|i|they|it|have|has|had|is|are|was|for|to|please|would|should|will|also|if|here|hai|hain|ide|idhe|antha|working|selling|based|on|by|liye|ke|website|site|app)$/i;
const NOT_A_BUSINESS_RE = /(?<![\p{L}])(?:bit|little|lot|beginner|fan|student|team|website|site|app|blog|page|campaign|sale|new\s+batch|long)(?![\p{L}])/iu;
const BIZ_NAME_LEAD_RE = /^\s*,?\s+(?:(?:is\s+)?called|named|(?:(?:the|our|its)\s+)?name\s+is|name\s*[-–:])\s+/iu;
const BIZ_PLACE_RE = /^(?:in|at|near|from)$/i;

/** "a driving school in hebbal, name is Safe Wheels" -> "a driving school in hebbal called Safe Wheels". */
const tidyBusiness = (q: string) => q.replace(/\s*,?\s+(?:(?:the|our|its)\s+)?name\s+is\s+/iu, ' called ').replace(/\s+(?:hai|hain|ide|idhe)(?=\s*,)/iu, '');

/** Where the client says what their business is: "a small cafe in Saraswathipuram called Bean There". */
function findBusiness(text: string, sentence: Piece): { start: number; end: number } | null {
  const wordAt = (pos: number) => {
    const m = /^(\s*)((?:[\p{L}\d&'’+-]|\.(?=\p{L}))+)/u.exec(text.slice(pos, sentence.end));
    return m && { word: m[2], start: pos + m[1].length, end: pos + m[0].length };
  };
  const isCap = (w: string) => /^[\p{Lu}\d&]/u.test(w);
  for (const [kind, re] of BIZ_START_RES.entries()) {
    const m = re.exec(sentence.text);
    if (!m) continue;
    const start = sentence.start + m.index + m[0].length;
    let end = start;
    let count = 0;
    let placed = false;
    for (let w = wordAt(end); w && count < 9; w = wordAt(end)) {
      // "mithai ki dukaan": "ki" joins the words; "ke liye" ends them
      const joins = kind === 2 && /^k[aei]$/i.test(w.word);
      if (!joins && BIZ_STOP_RE.test(w.word)) break;
      if (/^(?:called|named)$/i.test(w.word)) break;
      if (BIZ_PLACE_RE.test(w.word)) {
        const place = wordAt(w.end);
        if (placed || !place || !count || BIZ_STOP_RE.test(place.word) || /^(?:the|a|an)$/i.test(place.word)) break;
        end = place.end;
        placed = true;
        const more = wordAt(end);
        if (more && isCap(more.word) && isCap(place.word)) end = more.end;
        break;
      }
      end = w.end;
      count++;
    }
    const noun = text.slice(start, end).replace(/^(?:an?|the|our|my)(?:\s+|$)/i, '');
    // "my shop" says nothing new; "a gym" does when the client says they run it
    const aside = /^(?:\s+(?:hai|hain|ide|idhe))?\s*,\s*(?=(?:\p{Lu}[\p{L}\d'’&]*)(?:\s+[\p{Lu}&][\p{L}\d'’&]*)*\s*(?:[,.]|$|antha))/u.exec(text.slice(end, sentence.end));
    if (!noun || (kind > 0 && wordCount(noun) < 2 && !placed && !aside) || /^(?:small\s+|new\s+|own\s+)*(?:business|shop|store|company)$/i.test(noun) || NOT_A_BUSINESS_RE.test(noun) || (kind > 1 && noun.search(BUSINESS_NOUN_RE) < 0)) continue;
    // the name: "called Bean There", ", name is Safe Wheels", "hai, Gupta Sweets"
    const after = text.slice(end, sentence.end);
    const lead = BIZ_NAME_LEAD_RE.exec(after);
    const nameFrom = lead ? end + lead[0].length : aside ? end + aside[0].length : -1;
    if (nameFrom >= 0) {
      let to = nameFrom;
      for (let i = 0, w = wordAt(to); w && i < 5; i++, w = wordAt(to)) {
        const first = wordAt(nameFrom)!;
        if (isCap(first.word) ? !isCap(w.word) : i >= 2 || BIZ_STOP_RE.test(w.word) || BIZ_PLACE_RE.test(w.word)) break;
        to = w.end;
      }
      if (to > nameFrom) end = to;
    }
    return { start: /^(?:our|my)\s/i.test(text.slice(start)) ? start + text.slice(start).search(/\s/) + 1 : start, end };
  }
  return null;
}

const LANGS = 'english|kannada|hindi|tamil|telugu|malayalam|marathi|bengali|gujarati|urdu|punjabi|odia|konkani|tulu';
const LANG_RE = wb(`(?:${LANGS})(?:(?:\\s*,\\s*|\\s+and\\s+|\\s*&\\s*)(?:${LANGS}))*`);

const PERHAPS_RE = wb('perhaps|possibly');
const EXACT_COUNT_RE = wb('(?:exactly|only|total(?:\\s+of)?)\\s+\\d+\\s+(?:products?|items?|photos?|courses?|rooms?|dishes|services?|listings?|properties|flats|videos?)');

const HEDGE_RE = wb('maybe|later|perhaps|if\\s+possible|optional|might');
/** A question that is really a request: "Can you make a website for my shop?", "Please could you...". */
const REQUEST_START_RE = /^(?:(?:hi|hello|hey|sir|madam|ma'am|bro)[\s,!.]+)*(?:please\s+)?(?:can|could|will|would)\s+(?:you|u)\b|^please\b/i;
/** Common Kannada / Hindi words in mixed-language requests. Clauses with them keep the short English quote, so these words are never part of a Confirmed fact. */
const NON_ENGLISH_RE = wb(
  'namma|nanna|ondu|beku|bekku|maadi|madi|irli|idhe|ide|ge|alli|mujhe|muje|chahiye|chaiye|ke|liye|ka|ki|hai|hain|hona|hoga|apne|apna|apni|mera|meri|mere|hamara|hamare|hamari|aur|bhi|wala|wali|karo|kar|dena|dedo|chahte|chahta|chahti|mattu|irbeku|agbeku|haaki|saaku|olage|antha|jisme|sirf|lenge',
);

// ---------------------------------------------------------------------------
// Helpers

function matchesIn(text: string, piece: Piece, re: RegExp): { start: number; end: number; m: RegExpMatchArray }[] {
  const flags = re.flags.includes('g') ? re.flags : re.flags + 'g';
  const rx = new RegExp(re.source, flags);
  const slice = text.slice(piece.start, piece.end);
  return [...slice.matchAll(rx)]
    .filter((m) => m[0].length > 0)
    .map((m) => ({ start: piece.start + m.index, end: piece.start + m.index + m[0].length, m }));
}

function lowerFirst(s: string): string {
  return s.charAt(0).toLowerCase() + s.slice(1);
}

function overlaps(a: { start: number; end: number }, b: { start: number; end: number }): boolean {
  return a.start < b.end && b.start < a.end;
}

/** "40-50k" -> 40000 and 50000; "₹1.5 lakh" -> 150000. Null when no amount is found. */
export function parseAmounts(q: string): number[] | null {
  const all = [
    ...q.matchAll(/(₹|(?<![\p{L}])rs\.?\s?|(?<![\p{L}])inr\s?)?(\d[\d,]*(?:\.\d+)?)\s?(k|lakhs?|l|hazaa?r|hajaa?r|thousand|saa?vira)?(?![\p{L}])(?:\s?(?:-|–|to|(?<=\bbetween\b.*)and)\s?(?:₹|rs\.?\s?)?(\d[\d,]*(?:\.\d+)?)\s?(k|lakhs?|l|hazaa?r|hajaa?r|thousand|saa?vira)?(?![\p{L}]))?/giu),
  ];
  // prefer a figure marked as money (₹, rs, k, lakh), else a number of at least 1,000
  const found = all.find((x) => x[1] || x[3] || x[5]) ?? all.find((x) => Number(x[2].replace(/,/g, '')) >= 1000);
  if (!found) return null;
  const m = [found[0], found[2], found[3], found[4], found[5]];
  const unit = (u?: string) => (!u ? 1 : /^l/i.test(u) ? 100000 : 1000);
  const num = (s: string) => Number(s.replace(/,/g, ''));
  // "40-50k": the unit after the second number applies to both
  const u2 = unit(m[4] ?? m[2]);
  const u1 = m[3] ? unit(m[2] ?? m[4]) : unit(m[2]);
  const a = num(m[1]) * u1;
  if (!Number.isFinite(a) || a <= 0) return null;
  if (!m[3]) return [a];
  const b = num(m[3]) * u2;
  return Number.isFinite(b) && b > 0 ? [a, b] : [a];
}

const inr = (n: number) => n.toLocaleString('en-IN');

/** The budget question: "Is ₹40,000–50,000 a firm limit, or can it go higher?" Never asks about currency. */
export function budgetQuestion(quote: string): string {
  const amounts = parseAmounts(quote);
  if (!amounts) return getItem(5).question;
  const figure = amounts.length === 2 ? `₹${inr(amounts[0])}–${inr(amounts[1])}` : `₹${inr(amounts[0])}`;
  return `Is ${figure} a firm limit, or can it go higher?`;
}

/** Words that make a stated budget soft: "40-50k, flexible", "15k or more", "minimum 20k", "20k+". */
const BUDGET_SOFT_RE = wb(
  'flexible|negotiable|not\\s+fixed|can\\s+(?:stretch|increase|go\\s+(?:up|higher))|or\\s+(?:more|above|so)|and\\s+above|to\\s+start(?:\\s+with)?|give\\s+or\\s+take|minimum|at\\s+least|starting\\s+(?:from|at)',
);
/** A limit word right before an amount: "under 10k", "up to ₹15,000", "not more than 20k". */
const BUDGET_LIMIT_RE = /(?<![\p{L}])(?:under|below|up\s*to|upto|within|less\s+than|not\s+more\s+than|max(?:imum)?|tak)\s*$/iu;
/** "about", "around"... make a budget soft only at the end of its phrase ("30k, approx."), not before another thing ("about 4 pages"). */
const BUDGET_APPROX_END = /^(?:approx(?:imately)?\.?|roughly|around|about)(?=\s*(?:[.,;!?)]|$))/i;

/** How many separate amounts (a range counts once) the quote has: "40-50k but 30k max" has 2. */
export function amountCount(q: string): number {
  return [...q.matchAll(new RegExp(AMOUNT_RE.source, 'giu'))].length;
}

/** Between a figure and a higher ceiling: ", can stretch to", "but we can go up to", "willing to go till". */
const CEILING_LINK_RE =
  /^[\s,;-]*(?:(?:but|and|or)\s+)?(?:(?:i|we)\s+)?(?:can|could|may|might|will|am\s+willing\s+to|are\s+willing\s+to|willing\s+to)\s+(?:stretch|go|increase|extend|push|pay|spend)(?:\s+(?:it|up|higher|a\s+bit|a\s+little))*\s+(?:to|till|until|upto|up\s+to)\s*$/i;
const CEILING_TAIL_RE = /^\s+(?:if\s+(?:really\s+)?(?:needed|required|necessary)|at\s+(?:the\s+)?most|max(?:imum)?)(?![\p{L}])/iu;
const CEILING_SOFT_RE = /(?<![\p{L}])(?:around|about|approx(?:imately)?|roughly|flexible|negotiable|not\s+fixed)(?![\p{L}])/iu;

export interface BudgetCeiling {
  start: number;
  end: number;
  quote: string;
  /** The usual figure or range: [a] or [a, b]. */
  usual: number[];
  /** The stated maximum. */
  max: number;
  /** Part of it is approximate ("around 20-25k"). */
  soft: boolean;
}

/**
 * "Budget around 20-25k, can stretch to 30k if needed": a figure or range plus a higher stated maximum is
 * ONE budget (a range with a ceiling), never two competing figures.
 */
export function findBudgetCeilings(text: string): BudgetCeiling[] {
  const out: BudgetCeiling[] = [];
  for (const sentence of splitSentences(text)) {
    const amounts = [...sentence.text.matchAll(new RegExp(AMOUNT_RE.source, 'giu'))].map((m) => ({
      start: sentence.start + m.index,
      end: sentence.start + m.index + m[0].length,
    }));
    for (let i = 0; i + 1 < amounts.length; i++) {
      const a = amounts[i];
      const b = amounts[i + 1];
      if (!CEILING_LINK_RE.test(text.slice(a.end, b.start))) continue;
      const usual = parseAmounts(text.slice(a.start, a.end));
      const maxAmounts = parseAmounts(text.slice(b.start, b.end));
      if (!usual || !maxAmounts || maxAmounts.length !== 1 || maxAmounts[0] <= Math.max(...usual)) continue;
      // the budget word and an approximate word before the figure ("Budget around 20-25k")
      const before = text.slice(sentence.start, a.start);
      const lead = /(?<![\p{L}])(?:(?:my|our|the|total)\s+)?(?:budget|cost|price)(?:\s+(?:is|of|will\s+be|:))?\s*(?:(?:around|about|approx(?:imately)?|roughly|under|within|max(?:imum)?)\s+)?$|(?<![\p{L}])(?:around|about|approx(?:imately)?|roughly)\s+$/iu.exec(before);
      const start = lead ? sentence.start + lead.index : a.start;
      const tail = CEILING_TAIL_RE.exec(text.slice(b.end, sentence.end));
      const end = b.end + (tail ? tail[0].length : 0);
      const quote = text.slice(start, end);
      out.push({ start, end, quote, usual, max: maxAmounts[0], soft: CEILING_SOFT_RE.test(quote) });
      i++;
    }
  }
  return out;
}

/** The one budget point for a range with a stated maximum. */
export function ceilingPoint(c: BudgetCeiling, id = ''): Point {
  const usual = c.usual.length === 2 ? `₹${inr(c.usual[0])}–${inr(c.usual[1])}` : `₹${inr(c.usual[0])}`;
  const max = `₹${inr(c.max)}`;
  const base = { id, decision: 5 as const, quote: c.quote, source: 'rule' as const, sticky: true };
  if (!c.soft) return { ...base, label: 'Confirmed', statement: `Budget: ${usual}, up to ${max} at most` };
  return {
    ...base,
    label: 'Unclear',
    statement: `Budget: about ${usual}, up to ${max} at most`,
    reason: 'The client gives a range and a maximum, but the range is approximate.',
    question: `Should I quote within ${usual}, with ${max} as the absolute maximum?`,
  };
}

function questionForVague(v: VagueMatch, decision: DecisionRef): string | undefined {
  const q = v.quote;
  switch (v.group.key) {
    case 'time':
      return getItem(4).question;
    case 'look':
      return getItem(7).question;
    case 'comparison':
      if (/^(?:same as|similar to)/i.test(q))
        return `You said "${q}". What exactly should match: the pages, the design, the features, or all of them?`;
      return `"${q}" can mean a lot. Which parts do you actually need: product listing, search, cart, online payments, customer accounts, delivery tracking?`;
    case 'money':
      return getItem(5).question;
    case 'size':
      if (decision === 2) return getItem(2).question;
      if (decision === 5) return budgetQuestion(q);
      // "small website": the pages question asks for the number, so there is no second question about size
      if (PROJECT_SIZE_WORDS.has(v.phrase)) return undefined;
      return `You said "${q}". What is the exact number, or a firm maximum?`;
    case 'quality':
      return `What does "${q}" mean for you, so we can both check it is done?`;
    case 'scope':
      return `"${q}" leaves the list open. What must be in the first version, and what can wait?`;
  }
}

/** Decision, reason, question and statement for a vague word, as the rules would show it. */
export function vagueDetails(v: VagueMatch): { decision: DecisionRef; reason: string; question?: string; statement: string } {
  const decision = vagueDecision(v);
  return { decision, reason: v.group.reason, question: questionForVague(v, decision), statement: `${v.group.statement}: "${v.quote}"` };
}

function vagueDecision(v: VagueMatch): DecisionRef {
  if (v.group.key === 'size' || v.group.key === 'scope') {
    if (/₹|\brs\b|\d\s?k\b|lakh|budget/i.test(v.quote)) return 5;
    if (/\bpages?\b|\bscreens?\b/i.test(v.quote)) return 2;
  }
  return v.group.decision;
}

// ---------------------------------------------------------------------------
// Detectors

function detectProject(text: string, clause: Piece, vague: VagueMatch[]): Raw[] {
  for (const { start, end, m } of matchesIn(text, clause, PROJECT_RE)) {
    const prefix = m[1] ?? '';
    const noun = m[2];
    if (/^(?:store|shop)$/i.test(noun) && !/online|commerce/i.test(prefix)) continue;
    // "same as the playo app": a site to compare with, not the one to build ("like a booking website" is)
    if (/(?<![\p{L}])(?:like|as|similar\s+to|inspired\s+by)\s+(?!(?:an?|my|our)\s)(?:[\p{L}\d.'’-]+\s+){1,3}$/iu.test(text.slice(clause.start, start)) && !/(?<![\p{L}])(?:would|we|i)\s+(?:also\s+)?like\s/iu.test(text.slice(clause.start, start))) continue;
    // "my friend has a site like petsworld.com": somebody else's site, named for its look
    const before = text.slice(clause.start, start);
    if (/(?<![\p{L}])(?:fri?e?nds?|cousin|brother|sister|uncle|neighbou?r|competitors?|they|he|she|someone)(?:['’]s)?\s+(?:(?:also|already)\s+)?(?:(?:has|have|had|got|made)\s+)?(?:an?\s+|the\s+)?$/iu.test(before)) continue;

    // "I paid 25k for my old site": the old one, not the one to build
    if (/(?<![\p{L}])(?:paid|spent)(?![\p{L}])[^.]*$/iu.test(before)) continue;

    // purpose: "website for my clothing business"
    const rest = text.slice(end, clause.end);
    const forMatch = /(?<![\p{L}])for\s+/iu.exec(rest);
    let quoteStart = start;
    let quoteEnd = end;
    let purpose = '';
    if (forMatch) {
      const between = { start: end, end: end + forMatch.index };
      const betweenText = text.slice(between.start, between.end);
      const adjacent = betweenText.trim() === '';
      const coveredByVague =
        !adjacent &&
        wordCount(betweenText) <= 4 &&
        [...betweenText].every((ch, i) => /\s/.test(ch) || vague.some((v) => v.start <= between.start + i && between.start + i < v.end));
      if (adjacent || coveredByVague) {
        const purposeStart = between.end;
        const afterFor = purposeStart + forMatch[0].length;
        const tokenRe = /[^\s,.;:!?()]+/gy;
        let pos = afterFor;
        let lastEnd = -1;
        let count = 0;
        const words: { s: number; e: number; w: string }[] = [];
        while (pos < clause.end && count < 8) {
          while (pos < clause.end && text[pos] === ' ') pos++;
          tokenRe.lastIndex = pos;
          const t = tokenRe.exec(text);
          if (!t || t.index !== pos || pos >= clause.end) break;
          const word = t[0].toLowerCase();
          const nextWord = /^\s+([^\s,.;:!?()]+)/.exec(text.slice(pos + t[0].length))?.[1] ?? '';
          const andKeeps = word === 'and' && words.length > 0 && PURPOSE_KEEP_AND.test(words[words.length - 1].w) && PURPOSE_KEEP_AND.test(nextWord);
          if ((PURPOSE_STOP.has(word) && !andKeeps) || vague.some((v) => v.start === pos)) break;
          words.push({ s: pos, e: pos + t[0].length, w: t[0] });
          lastEnd = pos + t[0].length;
          pos = lastEnd;
          count++;
        }
        if (lastEnd > 0) {
          purpose = text.slice(purposeStart, lastEnd);
          if (adjacent) quoteEnd = lastEnd;
          else {
            quoteStart = purposeStart;
            quoteEnd = lastEnd;
          }
        }
      }
    }
    const thing = text.slice(start, end);
    return [
      {
        kind: 'project',
        decision: 1,
        start: quoteStart,
        end: quoteEnd,
        statement: cap(purpose ? `${thing} ${purpose}` : thing),
        name: cap(thing),
        clause,
      },
    ];
  }
  return [];
}

const PAGE_ITEM = "[\\p{L}][\\p{L}'’-]*(?:[ \\t]+[\\p{L}][\\p{L}'’-]*)?";
/** The list right after a page count: "4 pages - home, classes, gallery, contact", "4 pages: Home, Our Story". */
const COUNTED_LIST_RE = new RegExp(`^[ \\t]*[-–:(][ \\t]*(${PAGE_ITEM}(?:(?:${PAGE_SEP})${PAGE_ITEM})+)(?=[ \\t]*(?:[.;!?)\\n]|$))`, 'iu');

/**
 * Pages are settled only by a page count ("5-page", "4 pages") or an explicit list of two or more pages
 * ("Home, About, Contact"). One mentioned page ("a gallery", "contact page") is not a decision on pages.
 */
export function settlesPages(quote: string): boolean {
  for (const m of quote.matchAll(new RegExp(PAGE_COUNT_RE.source, 'giu'))) if (!PAGE_RANGE_RE.test(m[1])) return true;
  for (const m of quote.matchAll(new RegExp(PAGE_RUN_RE.source, 'giu'))) if (m[0].split(PAGE_SEP_RE).filter((x) => x.trim()).length >= 2 && !FEATURE_NEXT_RE.test(quote.slice(m.index + m[0].length))) return true;
  return pageNames(quote).length >= 2;
}

/** A page name followed by one of these is a feature: "location map", "contact form", "gallery section". */
const FEATURE_NEXT_RE = /^\s+(?:map|maps|form|forms|button|link|feed|card|board|list|photos?|details|info)(?![\p{L}])/iu;
const LIST_LEAD_RE = /(?<![\p{L}])(?:pages?|screens?|sections?)(?:[ \t]+[\p{L}]+){0,2}[ \t]*(?:[-–:(]+|are|(?:will|would|should|can)[ \t]+be|=)[ \t]*(?:the[ \t]+)?/iu;
const LIST_START_RE = /^(?:(?:actually|ok|okay|yes|so|and|also|just|only|we|i|need|want|should\s+have|have|pages?|with)\s+)*/i;
const NOT_A_PAGE_RE = /(?<![\p{L}])(?:form|button|map|feed|integration|gateway|whatsapp|chat|website|site|app|budget|colou?rs?|is|are|will|not|no)(?![\p{L}])/iu;

/**
 * A list of pages with any names in it: "screens - login, menu, plan", or a sentence that is only a list
 * ("home, courses, fees, gallery, contact"), which needs two names the rules know.
 */
function findPageList(text: string, sentence: Piece): { start: number; end: number; names: string[] } | null {
  const lead = LIST_LEAD_RE.exec(sentence.text);
  const from = sentence.start + (lead ? lead.index + lead[0].length : LIST_START_RE.exec(sentence.text)![0].length);
  const body = /^[^.;!?\n():]*/.exec(text.slice(from, sentence.end))![0];
  const known = new RegExp(`^(?:${PAGE_NAME})$`, 'iu');
  const names: string[] = [];
  let end = from;
  let at = 0;
  let whole = true;
  for (const part of body.split(new RegExp(`(${PAGE_SEP})`, 'i'))) {
    const isSep = new RegExp(`^(?:${PAGE_SEP})$`, 'i').test(part);
    if (!isSep) {
      const name = part.trim().replace(/^(?:an?|the)\s+/i, '').replace(/\s+pages?$/i, '');
      if (!name || wordCount(name) > 2 || !/^[\p{L}'’ -]+$/u.test(name) || NOT_A_PAGE_RE.test(name)) {
        whole = false;
        break;
      }
      names.push(name);
      end = from + at + part.trimEnd().replace(/\s+pages?$/i, '').length;
    }
    at += part.length;
  }
  const knownCount = names.filter((n) => known.test(n)).length;
  if (names.length < 2 || knownCount < 1) return null;
  if (!lead && (!whole || names.length < 3 || knownCount < 2)) return null;
  const lead0 = /^\s*(?:(?:an?|the)\s+)?/i.exec(text.slice(from, end))![0].length;
  return { start: from + lead0, end, names };
}

/** The pages in a page point's quote, or [] when it only has a count. */
export function pageNames(quote: string): string[] {
  const text = fixTypos(quote).text;
  return splitSentences(text)
    .flatMap((s) => detectPages(text, s))
    .filter((r) => /^Pages:/.test(r.statement))
    .flatMap((r) => r.statement.replace(/^Pages:\s*/, '').split(/\s*,\s*/));
}

function detectPages(text: string, sentence: Piece): Raw[] {
  const out: Raw[] = [];
  const full = findPageList(text, sentence);
  for (const { start, end, m } of matchesIn(text, sentence, PAGE_COUNT_RE)) {
    const n = m[1].toLowerCase().replace(/\s*(?:–|to)\s*/, '-');
    const range = PAGE_RANGE_RE.test(m[1]);
    out.push({
      kind: 'pages', decision: 2, start, end, clause: sentence,
      // "2-3 pages" is a range, not an exact count
      fixed: range ? { label: 'Unclear', reason: 'No exact count. Ask for the number.', question: getItem(2).question } : undefined,
      statement: n === 'single' || n === 'one' || n === '1' ? 'Single page' : `${n} pages`,
      name: `${n} pages`,
    });
    // the listed pages, also ones that are not common page names ("classes")
    const list = COUNTED_LIST_RE.exec(text.slice(end, sentence.end));
    if (!list || !new RegExp(PAGE_RUN_RE.source, 'iu').test(list[1])) continue;
    const listStart = end + list[0].indexOf(list[1]);
    const names = list[1].split(PAGE_SEP_RE).map((s) => s.trim()).filter(Boolean);
    out.push({
      kind: 'pages', decision: 2, start: listStart, end: listStart + list[1].length, clause: sentence,
      statement: `Pages: ${names.map(cap).join(', ')}`,
      name: `${names.join(', ')} pages`,
    });
  }
  if (full && !out.some((o) => /^Pages:/.test(o.statement) && o.start <= full.start && full.end <= o.end)) {
    for (let i = out.length - 1; i >= 0; i--) if (/^Pages:/.test(out[i].statement)) out.splice(i, 1);
    out.push({
      kind: 'pages', decision: 2, start: full.start, end: full.end, clause: sentence,
      statement: `Pages: ${full.names.map(cap).join(', ')}`, name: `${full.names.join(', ')} pages`,
    });
  }
  for (const run of matchesIn(text, sentence, PAGE_RUN_RE)) {
    const { start, m } = run;
    let end = run.end;
    let names = m[0].split(PAGE_SEP_RE).map((s) => s.trim()).filter(Boolean);
    // "menu and location map": the last one is a feature, not a page
    if (FEATURE_NEXT_RE.test(text.slice(end))) {
      names = names.slice(0, -1);
      if (!names.length) continue;
      end = start + m[0].slice(0, m[0].toLowerCase().lastIndexOf(m[0].split(PAGE_SEP_RE).pop()!.toLowerCase())).replace(new RegExp(`(?:${PAGE_SEP})$`, 'i'), '').length;
    }
    if (out.some((o) => /^Pages:/.test(o.statement) && overlaps(o, { start, end }))) continue;
    if (names.length < 2) {
      if (full) continue;
      const single = names[0]?.toLowerCase() ?? '';
      const followedByPage = /^\s+(?:page|section)\b/i.test(text.slice(end));
      if (!UNAMBIGUOUS_PAGES.has(single) && !followedByPage) continue;
    }
    out.push({
      kind: 'pages', decision: 2, start, end, clause: sentence,
      statement: `Pages: ${names.map(cap).join(', ')}`,
      name: `${names.join(', ')} page${names.length > 1 ? 's' : ''}`,
    });
  }
  return out;
}

/** Where features are named in a clause (the longest match wins). */
function featureSpans(text: string, clause: Piece, isContent = false, loose = false): { start: number; end: number; def: FeatureDef }[] {
  const found: { start: number; end: number; def: FeatureDef }[] = [];
  for (const def of FEATURE_RES) {
    if (isContent && def.notInContent && !/gallery/i.test(clause.text)) continue;
    for (const { start, end } of matchesIn(text, clause, loose ? def.anyRx : def.rx)) found.push({ start, end, def });
  }
  found.sort((a, b) => b.end - b.start - (a.end - a.start) || a.start - b.start);
  const kept: typeof found = [];
  for (const f of found) if (!kept.some((k) => overlaps(k, f))) kept.push(f);
  return kept;
}

const PAGE_WORD_NEXT_RE = /^\s+page(?![\p{L}])/iu;

/** Features and single pages ("contact page") a clause names, for finding what the client drops. */
function thingsIn(text: string, clause: Piece): Thing[] {
  const features: Thing[] = featureSpans(text, clause, false, true).map(({ start, end, def }) => ({ start, end, name: def.name(text.slice(start, end)) }));
  const pages = matchesIn(text, clause, PAGE_RUN_RE)
    .filter(({ start, end, m }) => !PAGE_SEP_RE.test(m[0]) && PAGE_WORD_NEXT_RE.test(text.slice(end)) && !features.some((f) => overlaps(f, { start, end })))
    .map(({ start, end, m }) => ({ start, end, name: `${cap(m[0])} page`, page: true }));
  return [...features, ...pages];
}

/** Page names an exclusion takes out of a page list: the blog, gallery or menu, or "X page". */
export function excludedPageNames(quote: string): string[] {
  return matchesIn(quote, { text: quote, start: 0, end: quote.length }, PAGE_RUN_RE).flatMap(({ end, m }) => {
    const names = m[0].split(PAGE_SEP_RE).map((s) => s.trim().toLowerCase()).filter(Boolean);
    return names.filter((n, i) => UNAMBIGUOUS_PAGES.has(n) || (i === names.length - 1 && PAGE_WORD_NEXT_RE.test(quote.slice(end))));
  });
}

function detectFeatures(text: string, clause: Piece, isContent = false): Raw[] {
  return featureSpans(text, clause, isContent).map(({ start, end, def }) => {
    const matched = text.slice(start, end);
    const name = def.name(matched);
    let quoteEnd = end;
    let statement = name;
    if (FEATURE_EXTEND_RE.test(text.slice(end, clause.end))) {
      quoteEnd = clause.end;
      statement = cap(text.slice(start, quoteEnd));
    }
    return { kind: 'feature' as const, decision: 3, start, end: quoteEnd, statement, name, family: def.family, clause };
  });
}

function stripDeadlineLead(q: string): string {
  return q
    .replace(new RegExp(`^(?:${DONE_WORDS})\\s+`, 'i'), '')
    .trim();
}

/** The go-live date a quote states, without the words around it: "first version in 6 weeks" -> "6 weeks". Null when it has none. */
export function goLiveText(quote: string): string | null {
  const { text } = fixTypos(quote);
  const found = splitSentences(text).flatMap((s) => splitClauses(text, s)).flatMap((c) => detectDates(text, c)).filter((r) => r.kind === 'deadline');
  const best = found.find((r) => r.strong) ?? found[0];
  return best ? stripDeadlineLead(text.slice(best.start, best.end)).replace(/^(?:on\s+or\s+before|latest\s+by|by|before|on|until|till|in|within)\s+(?:the\s+)?/i, '') : null;
}

/** True when a date quote says when the site must be ready ("live by 1 June"), not only names a date. */
export function isGoLive(quote: string): boolean {
  const { text } = fixTypos(quote);
  return splitSentences(text).some((s) => splitClauses(text, s).some((c) => detectDates(text, c).some((r) => r.kind === 'deadline' && r.strong)));
}

/** True when a date quote is about an event ("Opening on 20 January"), not about when the site must be ready. */
export function isEventDate(quote: string): boolean {
  const { text } = fixTypos(quote);
  const found = detectDates(text, { text, start: 0, end: text.length });
  return found.some((r) => r.kind === 'event') && !found.some((r) => r.kind === 'deadline' && r.strong);
}

/** "World Environment Day is 5 June", "the meeting is on 30 March": the day of something, unless it is the site or the deadline. */
function happensOn(text: string, clause: Piece, dateStart: number): { start: number; end: number } | undefined {
  const m = /(?<![\p{L}])((?:[\p{L}'’-]+\s+){1,5})(is|falls|comes)\s+(?:on\s+)?(?:the\s+)?$/iu.exec(text.slice(clause.start, dateStart));
  if (!m || /(?<![\p{L}])(?:deadline|date|launch|it|site|website|app|live|delivery|target|timeline|budget|we|that|this)(?![\p{L}])/iu.test(m[1])) return undefined;
  const start = clause.start + m.index + m[1].length;
  return { start, end: start + m[2].length };
}

/** Whole words, without the g flag: safe to use with .test() again and again. */
const testable = (words: string) => new RegExp(wb(words).source, 'iu');
const GO_LIVE_WORD = '(?:web\\s*)?sites?|app|pages?|live|launch(?:ed)?|ready|done|deadline|deliver\\p{L}*|need(?:ed|s)?|want(?:ed|s)?|due|finish\\p{L}*|complet\\p{L}*';
const NOT_EVENT_RE = testable(`${GO_LIVE_WORD}|for|as|so|because|coz|since|before|after|and|but|if|when|send|budget`);
const HAS_EVENT_RE = new RegExp(`${EVENT_RE.source}|${HAPPENS_RE.source}`, 'iu');
/** "our shop launch is on 20 Jan": the launch of something else than the site. */
const OTHER_LAUNCH_RE = /(?<![\p{L}])(?:shop|product|book|brand|cafe|restaurant|clinic|salon|school|gym|album|film)(?:['’]s)?\s+launch(?:es|ing)?(?=(?:\s+is)?\s+(?:on\s+)?(?:the\s+)?$)/iu;

/**
 * An event that names its date without "starts on": "Grand opening: 20 January", "new batch from 1st Feb",
 * "1st Feb admission starts". Returns the whole phrase with the date.
 */
function eventPhrase(text: string, clause: Piece, start: number, end: number): { start: number; end: number } | null {
  const before = text.slice(clause.start, start);
  // the words before a colon or comma are another clause
  if (/^\s*(?:on\s+)?$/i.test(before)) {
    const label = /(?:^|[.!?\n,;:])[ \t]*([^.!?\n,;:]+)[:,]\s*$/.exec(text.slice(0, clause.start));
    if (label && wordCount(label[1]) <= 5 && HAS_EVENT_RE.test(label[1]) && !NOT_EVENT_RE.test(label[1])) {
      return { start: label.index + label[0].indexOf(label[1]), end };
    }
  }
  const from = /(?<![\p{L}])((?:[\p{L}'’-]+\s+){1,4})from\s+(?:the\s+)?$/iu.exec(before);
  if (from && !NOT_EVENT_RE.test(from[1])) return { start: clause.start + from.index, end };
  const after = new RegExp(`^\\s+(?:[-–]\\s*)?((?:[\\p{L}'’-]+\\s+){0,4}?)(?:${HAS_EVENT_RE.source})`, 'iu').exec(text.slice(end, clause.end));
  if (after && !NOT_EVENT_RE.test(after[1])) return { start, end: end + after[0].length };
  return null;
}

const GO_LIVE_WORD_RE = testable(GO_LIVE_WORD);
const OTHER_DATE_RE = testable('call|contact|meet|visit|discuss|talk|speak|available|free|closed|holiday|founded|established|since|started');

/** A date that is not about the project: "call me tomorrow", "closed on 26 Jan", "founded on 12 March 1998", "delivery in 2 days for customers". */
function isOtherDate(text: string, clause: Piece, start: number, end: number): boolean {
  const year = /(?<!\d)((?:19|20)\d\d)(?!\d)/.exec(text.slice(start, end));
  if (year && Number(year[1]) < new Date().getFullYear()) return true;
  const before = text.slice(clause.start, start);
  if (/(?<![\p{L}])deliver\p{L}*(?![\p{L}])/iu.test(before) && /^\s+(?:for|to)\s+(?:(?:our|all|the)\s+)?(?:customers?|clients?|orders?)(?![\p{L}])/iu.test(text.slice(end, clause.end))) return true;
  return OTHER_DATE_RE.test(before) && !GO_LIVE_WORD_RE.test(clause.text);
}

/** True when an answer only names a date about something else ("call me tomorrow"). */
export function namesOtherDate(quote: string): boolean {
  const clause = { text: quote, start: 0, end: quote.length };
  return matchesIn(quote, clause, DATE_RE).some((d) => isOtherDate(quote, clause, d.start, d.end));
}

function detectDates(text: string, clause: Piece): Raw[] {
  const out: Raw[] = [];
  const sends = CLIENT_SENDS_RE.test(clause.text);
  for (const { start, end } of matchesIn(text, clause, DATE_RE)) {
    const before = text.slice(clause.start, start);
    const prefix = DEADLINE_PREFIX_RE.exec(before);
    const qStart = prefix ? start - prefix[0].length : start;
    const lead = prefix?.[0].trim().toLowerCase() ?? '';
    // "i'll send the photos by monday", but "should be up by 20 Jan so we can send it"
    if (sends && !new RegExp(`^(?:${DONE_WORDS})(?![\\p{L}])`, 'iu').test(lead)) continue;
    if (isOtherDate(text, clause, start, end)) continue;
    const dateText = text.slice(start, end).replace(/^(?:by|before|until|till|on|in)\s+/i, '');
    const launch = OTHER_LAUNCH_RE.exec(before);
    const eventMatch = (launch && { start: clause.start + launch.index, end: clause.start + launch.index + launch[0].length }) ?? matchesIn(text, clause, EVENT_RE).find((e) => e.end <= start) ?? matchesIn(text, clause, HAPPENS_RE).find((e) => e.end <= start && wordCount(text.slice(e.end, start)) <= 2) ?? happensOn(text, clause, start);
    const isDeadlineLead = /\bup\b|online|live|launch|ready|done|deliver|complet|finish|deadline|due|need|want|by|before|until|till/.test(lead);
    // "admission starts by 1st Feb": still the day of the event, when nothing there is about the site
    const eventBy =
      !!eventMatch && /^(?:on\s+or\s+before|latest\s+by|by|before|until|till)(?:\s+the)?$/.test(lead) && !text.slice(eventMatch.end, qStart).trim() && !NOT_EVENT_RE.test(text.slice(clause.start, eventMatch.start));
    const phrase = eventMatch || isDeadlineLead ? null : eventPhrase(text, clause, start, end);
    if (phrase) {
      out.push({ kind: 'event', decision: 4, ...phrase, clause, statement: cap(text.slice(phrase.start, phrase.end)) });
      out.push(goLiveNotStated(phrase, clause, 'event', dateText));
      continue;
    }
    if (eventMatch && (!isDeadlineLead || eventBy || launch)) {
      const gap = text.slice(eventMatch.end, qStart);
      const evStart = wordCount(gap) <= 2 ? eventMatch.start : qStart;
      const word = text.slice(eventMatch.start, eventMatch.end).toLowerCase();
      const verb = /^(?:is|falls|comes)$/.test(word) || new RegExp(`^(?:${HAPPENS_RE.source})$`, 'iu').test(word);
      const eventName = verb || /^admission/.test(word) ? 'event' : word;
      let from = evStart;
      if (verb) {
        // "new batch starts 10 feb": up to 3 words before the verb say what happens
        const subject = /(?<![\p{L}\p{N}])(?:(?!(?:coz|because|since|as|so|and|but)\s)[\p{L}'’-]+\s+){0,5}$/iu.exec(text.slice(clause.start, eventMatch.start))![0];
        from = eventMatch.start - subject.length;
        out.push({ kind: 'event', decision: 4, start: from, end, clause, statement: cap(text.slice(from, end)) });
      } else out.push({ kind: 'event', decision: 4, start: evStart, end, clause, statement: cap(`${eventName} on ${dateText}`) });
      out.push(goLiveNotStated({ start: from, end }, clause, eventName, dateText));
      continue;
    }
    // "Launch on 1 Jan for our shop opening": the event behind the date is part of the quote
    const forEvent = DEADLINE_FOR_EVENT_RE.exec(text.slice(end, clause.end));
    const qEnd = forEvent && new RegExp(`(?:${EVENT_RE.source})$`, 'iu').test(forEvent[0]) ? end + forEvent[0].length : end;
    out.push({ kind: 'deadline', decision: 4, start: qStart, end: qEnd, clause, statement: '', strong: isDeadlineLead });
  }
  return out;
}

function goLiveNotStated(span: { start: number; end: number }, clause: Piece, eventName: string, dateText: string): Raw {
  return {
    kind: 'event', decision: 4, ...span, clause,
    statement: `Go-live date not stated (the ${eventName} is on ${dateText})`,
    fixed: {
      label: 'Unclear',
      reason: `The ${eventName} date is not the same as the go-live date. The page usually needs to be live before it.`,
      question: `Your ${eventName} is on ${dateText}. What date should it go live: a week before, or earlier?`,
    },
  };
}

/**
 * One go-live date per message: with "live by 1 June" stated, "World Environment Day is 5 June" is the event
 * behind it, and the go-live date is no longer an open question. An event date alone is never a fact about the
 * deadline: only the open question stays.
 */
function keepGoLive(raws: Raw[], text: string, vague: VagueMatch[]): void {
  // "needed next week" is not a date yet
  const deadlines = raws.filter((r) => r.kind === 'deadline' && !vague.some((v) => overlaps(v, r)));
  if (!deadlines.length) {
    for (let i = raws.length - 1; i >= 0; i--) if (raws[i].kind === 'event' && !raws[i].fixed) raws.splice(i, 1);
    return;
  }
  const strong = deadlines.some((r) => r.strong);
  for (let i = raws.length - 1; i >= 0; i--) {
    const r = raws[i];
    if (r.kind === 'event' && r.fixed) raws.splice(i, 1);
    else if (strong && r.kind === 'deadline' && !r.strong) {
      const whole = wordCount(r.clause.text) <= 8 && r.clause.end > r.clause.start;
      const start = whole ? r.clause.start : r.start;
      const end = whole ? r.clause.end : r.end;
      raws[i] = { ...r, kind: 'event', start, end, statement: cap(text.slice(start, end)) };
    }
  }
}

const PRICED = 'students?|customers?|members?|guests?|parents|people|users?|trips?|tours?|tickets?|rooms?|classes|courses?|products?|items?|plans?|packages?|fees?';
const OTHER_AMOUNT_BEFORE = new RegExp(
  `(?<![\\p{L}])(?:(?:${PRICED})\\s+(?:(?:will|can|should|have\\s+to|to)\\s+)?(?:pay|pays|paid|paying|costs?|starts?|starting|are|is|from|ranges?|at)|fees?|paid|already\\s+spent|advance|deposit)(?![\\p{L}])[^\\d]{0,20}$`,
  'iu',
);
const OTHER_AMOUNT_AFTER =
  /^\s*(?:(?:as\s+)?(?:an?\s+)?(?:advance|deposit)|(?:per|\/|an?)\s*(?:month|person|head|class|kg|day|hour|student|piece|night|plate|session|member|ticket|product|item)|each|monthly)(?![\p{L}])/iu;

/** An amount that is not the budget: "students pay 2000 rs per month", "I paid 25k for my old site", "5000 advance". */
function isOtherAmount(text: string, sentence: Piece, start: number, end: number): boolean {
  const before = text.slice(sentence.start, start);
  if (/(?<![\p{L}])budget(?![\p{L}])/iu.test(sentence.text)) return false;
  return OTHER_AMOUNT_BEFORE.test(before) || OTHER_AMOUNT_AFTER.test(text.slice(end, sentence.end));
}

/** True when an answer only names an amount about something else ("5000 advance"). */
export function namesOtherAmount(quote: string): boolean {
  const all = { text: quote, start: 0, end: quote.length };
  return matchesIn(quote, all, /\d[\d,]*/g).some((a) => isOtherAmount(quote, all, a.start, a.end));
}

function detectBudget(text: string, clause: Piece, sentence: Piece): Raw[] {
  return matchesIn(text, clause, AMOUNT_RE).filter((a) => !isOtherAmount(text, sentence, a.start, a.end)).map(({ start, end }) => {
    const before = text.slice(clause.start, start);
    const bw = BUDGET_WORD_RE.exec(before);
    // "under 10k", "up to ₹15,000", "max 20k": the limit word is part of the figure
    const limit = BUDGET_LIMIT_RE.exec(before);
    const between = /(?<![\p{L}])between\s+$/iu.exec(before);
    const amountStart = between ? clause.start + between.index : limit ? clause.start + limit.index : start;
    const qStart = bw && wordCount(before.slice(bw.index)) <= 5 ? Math.min(clause.start + bw.index, amountStart) : amountStart;
    // "30 hazaar tak", "20k olage": "up to" comes after the figure
    const upTo = /^\s+(?:tak|olage|andar|ke\s+andar)(?![\p{L}])/iu.exec(text.slice(end, clause.end));
    const raw: Raw = { kind: 'budget', decision: 5, start: qStart, end: end + (upTo ? upTo[0].length : 0), clause, statement: '' };
    // "Budget 40-50k, flexible", "15k or more", "minimum 20k", "20k+": a soft word near the amount
    // (same sentence, before the next amount) keeps it open
    const rest = text.slice(end, sentence.end);
    const nextAmount = new RegExp(AMOUNT_RE.source, 'giu').exec(rest);
    // up to the next amount, and at most about 8 words
    const near = rest.slice(0, Math.min(nextAmount ? nextAmount.index : rest.length, 60));
    const lead = /^[\s,]*(?:(?:but|and|is|it's|its|it\s+is|quite|very|a\s+bit|bit|little|somewhat|max|maximum)[\s,]+)*/i.exec(rest)![0];
    let softStart = -1;
    let softEnd = -1;
    if (rest.startsWith('+')) {
      softStart = end;
      softEnd = end + 1;
    } else {
      const approx = BUDGET_APPROX_END.exec(rest.slice(lead.length));
      const strong = new RegExp(BUDGET_SOFT_RE.source, 'iu').exec(near);
      if (approx) {
        softStart = end + lead.length;
        softEnd = softStart + approx[0].replace(/\.$/, '').length;
      } else if (strong) {
        softStart = end + strong.index;
        softEnd = softStart + strong[0].length;
      }
    }
    // before the amount, inside the clause: "minimum 20k", "at least ₹20,000"
    const beforeSoft = new RegExp(`(?:${BUDGET_SOFT_RE.source})\\s*$`, 'iu').exec(text.slice(clause.start, start));
    if (softStart < 0 && beforeSoft) {
      softStart = clause.start + beforeSoft.index;
      softEnd = start;
    }
    if (softStart >= 0) {
      raw.start = Math.min(raw.start, softStart);
      raw.end = Math.max(end, softEnd);
      const amount = text.slice(start, end);
      raw.statement = `Budget: ${amount} (not a firm figure)`;
      raw.fixed = { label: 'Unclear', reason: 'The client gives a figure but says it is not fixed.', question: budgetQuestion(amount) };
    }
    return raw;
  });
}

function wholeClause(kind: Kind, decision: number, clause: Piece, text: string): Raw {
  let start = clause.start;
  const lead = /^(?:and|also|but|so)\s+/i.exec(clause.text);
  if (lead) start += lead[0].length;
  return { kind, decision, start, end: clause.end, clause, statement: cap(text.slice(start, clause.end)) };
}

function detectClauseFacts(text: string, clause: Piece): Raw[] {
  const out: Raw[] = [];
  if (CONTENT_RE.test(clause.text)) out.push(wholeClause('content', 6, clause, text));
  if (MAINTAIN_RE.test(clause.text)) out.push(wholeClause('support', 12, clause, text));
  if (clause.text.search(APPROVAL_RE) >= 0) out.push(wholeClause('approval', 8, clause, text));
  for (const { start, end } of matchesIn(text, clause, REVISIONS_RE)) {
    out.push({ kind: 'revisions', decision: 9, start, end, clause, statement: cap(text.slice(start, end)) });
  }
  for (const { start, end } of matchesIn(text, clause, DOMAIN_RE)) {
    const q = text.slice(start, end);
    out.push({ kind: 'domain', decision: 11, start, end, clause, statement: /\./.test(q) && !/\s/.test(q) ? `Domain: ${q}` : cap(q) });
  }
  for (const { start, end } of matchesIn(text, clause, SUPPORT_RE)) {
    out.push({ kind: 'support', decision: 12, start, end, clause, statement: cap(text.slice(start, end)) });
  }
  // "exactly 60 products"
  for (const { start, end } of matchesIn(text, clause, EXACT_COUNT_RE)) {
    out.push({ kind: 'language', decision: 'other', start, end, clause, statement: cap(text.slice(start, end)), name: cap(text.slice(start, end)) });
  }
  for (const { start, end, m } of matchesIn(text, clause, LANG_RE)) {
    const names = m[0].split(/\s*,\s*|\s+and\s+|\s*&\s*/i).filter(Boolean);
    const context = /language|version/i.test(clause.text);
    if (names.length < 2 && !context) continue;
    out.push({ kind: 'language', decision: 'other', start, end, clause, statement: `Languages: ${names.map(cap).join(' and ')}`, name: 'Languages' });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Labelling

const CLAUSE_KINDS: Kind[] = ['content', 'approval', 'support'];
const HEDGE_KINDS: Kind[] = ['project', 'pages', 'feature', 'design', 'language', 'domain', 'support'];

function resolve(raw: Raw, text: string, vague: VagueMatch[], wanted: Thing[]): { p: Point; start: number; end: number } {
  let { start, end } = raw;
  let label: Label = 'Confirmed';
  let reason: string | undefined;
  let question: string | undefined;
  let statement = raw.statement;

  // what the business is, is a fact about the client: no vague words, hedges or negatives to check
  if (raw.business) return { start, end, p: { id: '', label: 'Confirmed', decision: 1, statement, quote: text.slice(start, end), source: 'rule', business: true } };

  if (raw.fixed) {
    return {
      start, end,
      p: {
        id: '', label: raw.fixed.label, decision: raw.decision, statement, quote: text.slice(start, end),
        reason: raw.fixed.reason, question: raw.fixed.question, source: 'rule',
      },
    };
  }

  // "don't skip the blog": the negative word is about skipping
  const isWanted = wanted.some((t) => overlaps(t, raw));
  // "not more than 5 pages": an upper limit, not an exclusion
  const atMost = raw.kind === 'pages' || raw.kind === 'revisions' ? /(?<![\p{L}])(?:not|no)\s+(?:more|greater)\s+than\s+$/iu.exec(text.slice(0, start)) : null;
  if (atMost) {
    start = atMost.index;
    statement = `Up to ${lowerFirst(statement)}`;
  }
  const negAt = raw.kind === 'deadline' || raw.kind === 'event' || isWanted || atMost ? null : negationBefore(text, start, 3);
  const negAfterLen = raw.kind === 'deadline' || raw.kind === 'event' ? null : negationAfter(text.slice(end));
  const clauseHasNeg = CLAUSE_KINDS.includes(raw.kind) && text.slice(start, end).split(/\s+/).some(isNegationWord);
  if (negAt === null && negAfterLen !== null) {
    // "Login is not required."
    label = 'Excluded';
    end += negAfterLen;
    statement = `No ${lowerName(raw.name ?? raw.statement)}`;
  } else if (negAt !== null) {
    label = 'Excluded';
    start = negAt;
    const tail = /^\s+(?:needed|required|necessary)\b/i.exec(text.slice(end));
    if (tail) end += tail[0].length;
    statement = `No ${lowerName(raw.name ?? raw.statement)}`;
    // "No blog for now, we will add it later"
    const later = raw.kind === 'feature' ? laterTail(text, end) : null;
    if (later !== null) {
      end = later;
      statement = `${raw.name ?? raw.statement}: later phase`;
    }
  } else if (clauseHasNeg) {
    label = 'Unclear';
    reason = 'Contains a negative word, so check exactly what the client means.';
    question = `Just to check: "${text.slice(start, end)}" — what exactly do you mean?`;
  } else {
    const hits = vague.filter((v) => overlaps(v, { start, end }));
    if (hits.length) {
      label = 'Unclear';
      start = Math.min(start, ...hits.map((h) => h.start));
      end = Math.max(end, ...hits.map((h) => h.end));
      reason = hits[0].group.reason;
      question = raw.decision === 4 ? getItem(4).question : questionForVague(hits[0], raw.decision === 5 ? 5 : raw.decision);
    } else if (HEDGE_KINDS.includes(raw.kind)) {
      let grew = true;
      let hedged = false;
      const hedges = matchesIn(text, raw.clause, HEDGE_RE);
      while (grew) {
        grew = false;
        for (const h of hedges) {
          if (h.start >= start && h.end <= end) continue;
          // "enquiry form and maybe a 3d viewer": the "maybe" is about what comes after it
          if (h.start >= end && /^(?:maybe|perhaps|might|optional)$/i.test(text.slice(h.start, h.end)) && /^\s+(?!later|if\s|please|also|too)[\p{L}\d]/iu.test(text.slice(h.end, raw.clause.end))) continue;
          const gap = h.end <= start ? text.slice(h.end, start) : text.slice(end, h.start);
          if (h.end <= start || h.start >= end) {
            if (wordCount(gap) <= 2) {
              start = Math.min(start, h.start);
              end = Math.max(end, h.end);
              grew = true;
              hedged = true;
            }
          }
        }
      }
      if (hedged) {
        label = 'Unclear';
        const name = raw.name ?? raw.statement;
        statement = `${name} (client is unsure)`;
        reason = 'The client sounds unsure ("maybe", "later"). Ask whether it is part of this job.';
        question = raw.kind === 'feature' ? featureQuestion([name]) : `Should ${lowerFirst(name)} be in the first version, or added later as a separate job?`;
      }
    }
  }

  const quote = text.slice(start, end);
  if (raw.kind === 'budget') statement = `Budget: ${quote.replace(/^(?:budget|cost|price|pay|spend|quote)\s*(?:is|of|:|will be)?\s*/i, '')}`;
  if (raw.kind === 'deadline') statement = `Deadline: ${stripDeadlineLead(quote)}`;
  if (label === 'Unclear' && raw.kind === 'budget' && !question) question = getItem(5).question;
  return { start, end, p: { id: '', label, decision: raw.decision, statement, quote, reason, question, source: 'rule' } };
}

/** Only list words between two features: ", ", " or ", " system or ". */
const LIST_GAP_RE = /^(?:\s|,|\/|&|(?<![\p{L}])(?:or|and|nor|any|even|online|customer|system|option|options|feature|features|section|page)(?![\p{L}]))*$/iu;

/**
 * "No login, payments or chat", "without blog, chat and login", "don't want booking or login": the negative
 * word is about every feature in the list, up to the last "or" / "and". "No login, contact form" stays as it
 * is, and "no login and gallery" can be read both ways, so the gallery is asked about.
 */
function carryNegation(resolved: { p: Point; raw: Raw; start: number; end: number }[], sentences: Piece[], text: string): void {
  const features = resolved.filter((r) => r.raw.kind === 'feature').sort((a, b) => a.raw.start - b.raw.start);
  for (const [i, first] of features.entries()) {
    if (first.p.label !== 'Excluded' || first.start >= first.raw.start) continue;
    const sentence = sentences.find((s) => s.start <= first.start && first.end <= s.end);
    if (!sentence) continue;
    const chain: { r: (typeof features)[number]; gap: string }[] = [];
    let end = first.end;
    for (const r of features.slice(i + 1)) {
      const gap = text.slice(end, r.raw.start);
      if (r.p.label !== 'Confirmed' || r.raw.end > sentence.end || !LIST_GAP_RE.test(gap)) break;
      chain.push({ r, gap });
      end = r.raw.end;
    }
    const lastGap = (re: RegExp) => chain.reduce((found, c, at) => (re.test(c.gap) ? at : found), -1);
    const or = lastGap(/(?<![\p{L}])n?or(?![\p{L}])|\//iu);
    const and = lastGap(/(?<![\p{L}])and(?![\p{L}])|&/iu);
    const plainNo = /^no\s/i.test(first.p.quote);
    const last = plainNo ? or : Math.max(or, and);
    const wantedAfter = (c: { r: (typeof features)[number] }) => /^\s+(?:(?:is|are)\s+)?(?:needed|required|must|should|yes|chahiye|beku)(?![\p{L}])/iu.test(text.slice(c.r.raw.end));
    const samePage = (r: (typeof features)[number]) => {
      for (let k = resolved.length - 1; k >= 0; k--) if (resolved[k].raw.kind === 'pages' && resolved[k].p.label === 'Confirmed' && overlaps(resolved[k].raw, r.raw)) resolved.splice(k, 1);
    };
    if (last >= 0 && !wantedAfter(chain[last])) {
      for (const { r } of chain.slice(0, last + 1)) {
        samePage(r);
        r.start = first.start;
        r.end = r.raw.end;
        r.p = { ...r.p, label: 'Excluded', quote: text.slice(r.start, r.end), statement: `No ${lowerName(r.raw.name ?? r.raw.statement)}` };
      }
    } else if (plainNo && and === 0 && !/(?:needed|required|necessary)$/i.test(first.p.quote)) {
      const { r } = chain[0];
      const name = r.raw.name ?? r.raw.statement;
      samePage(r);
      r.p = { ...r.p, label: 'Unclear', statement: `${name} (wanted or not?)`, reason: 'It follows a "no", so it can be read both ways.', question: featureQuestion([name]) };
    }
  }
}

/** The thing after "maybe" / "perhaps" in a quote: "and maybe a 3d room viewer" -> "3d room viewer". */
export function unsureName(quote: string): string | null {
  const { text } = fixTypos(quote);
  const m = /(?<![\p{L}])(?:maybe|perhaps|possibly)(?![\p{L}])/iu.exec(text);
  return m ? (unsureThing(text, m.index + m[0].length, { text, start: 0, end: text.length })?.name ?? null) : null;
}

/** What an unsure word is about, when it is not a feature the rules know: "maybe a loyalty card" -> "loyalty card". */
function unsureThing(text: string, from: number, sentence: Piece): { name: string; end: number } | null {
  const m = /^\s+(?:(?:also|even|add|have|include|with)\s+)*(?:an?\s+|the\s+|some\s+)?(\d?(?!(?:we|i|you|it|that|this|they|can|will|later|after|in|by|next|on|at|if|not|even|more|less|around|about)(?![\p{L}]))[\p{L}][\p{L}'’-]*(?:\s+[\p{L}][\p{L}'’-]*){0,3})(?=\s*(?:$|[.,;!?)\n]))/iu.exec(text.slice(from, sentence.end));
  return m ? { name: m[1], end: from + m[0].length } : null;
}

// ---------------------------------------------------------------------------
// Main

export function runRules(clientText: string): RuleResult {
  const { text, toOriginal } = fixTypos(clientText);
  const ignored: string[] = [];
  const raws: Raw[] = [];
  const sentences = splitSentences(text).filter((s) => {
    if (INJECTION_RE.test(s.text)) {
      const at = toOriginal(s.start, s.end);
      ignored.push(clientText.slice(at.start, at.end));
      return false;
    }
    return true;
  });
  // reference sites and colours answer the design question, also after "something like"
  const designRefs = sentences.flatMap((s) => {
    const refs = matchesIn(text, s, DESIGN_REF_RE).map(({ start, end }) => ({ start, end, clause: s }));
    const only = COLOURS_ONLY_RE.exec(s.text);
    const at = only ? s.start + only[0].indexOf(only[1]) : 0;
    // "black and neon green, same style as playo": two or more colours that open the sentence
    const first = splitClauses(text, s)[0];
    const opening = !only && first && first.end < s.end ? COLOURS_ONLY_RE.exec(first.text) : null;
    if (opening && /\sand\s|&/.test(opening[1])) refs.push({ start: first.start + opening[0].indexOf(opening[1]), end: first.start + opening[0].indexOf(opening[1]) + opening[1].length, clause: s });
    return only ? [...refs, { start: at, end: at + only[1].length, clause: s }] : refs;
  });
  const inDesignRef = (r: { start: number; end: number }) => designRefs.some((d) => overlaps(d, r));
  const vagueAll = findVagueMatches(text).filter((v) => sentences.some((s) => v.start >= s.start && v.end <= s.end) && !inDesignRef(v));

  // what the client takes out: "skip the gallery for now, we will add it later"
  const drops: Drop[] = [];
  const wanted: Thing[] = [];
  for (const s of sentences) {
    // "Should we skip the blog?" is a question, not a decision
    if (/\?\s*$/.test(s.text) && !REQUEST_START_RE.test(s.text)) continue;
    const found = findDrops(text, s, (p) => thingsIn(text, p));
    drops.push(...found.drops);
    wanted.push(...found.kept);
  }

  for (const sentence of sentences) {
    const clauses = splitClauses(text, sentence);
    // in the whole sentence: "Colours: green and earthy brown"
    for (const { start, end } of matchesIn(text, sentence, DESIGN_RE)) {
      raws.push({ kind: 'design', decision: 7, start, end, clause: sentence, statement: `Design: ${text.slice(start, end).replace(/^(?:brand\s+)?colou?rs?\s*[:-]\s*/i, '')}` });
    }
    const contentSentence = clauses.some((c) => CONTENT_RE.test(c.text));
    if (!contentSentence) raws.push(...detectPages(text, sentence));
    for (const clause of clauses) {
      const isContent = CONTENT_RE.test(clause.text);
      raws.push(...detectProject(text, clause, vagueAll));
      raws.push(...detectFeatures(text, clause, isContent));
      if (!isContent) raws.push(...detectDates(text, clause));
      raws.push(...detectBudget(text, clause, sentence));
      raws.push(...detectClauseFacts(text, clause));
    }
  }

  keepGoLive(raws, text, vagueAll);
  for (const s of sentences) {
    const b = raws.some((r) => r.business) ? null : findBusiness(text, s);
    // "website for my clothing business" already says it
    if (!b || raws.some((r) => r.kind === 'project' && r.statement !== r.name && overlaps(r, b))) continue;
    raws.push({ kind: 'project', decision: 1, ...b, clause: { ...b, text: text.slice(b.start, b.end) }, business: true, statement: `Business: ${tidyBusiness(text.slice(b.start, b.end))}` });
  }

  for (let i = raws.length - 1; i >= 0; i--) {
    const r = raws[i];
    if (inDesignRef(r) || ((r.kind === 'feature' || r.kind === 'pages') && drops.some((d) => overlaps(d, r)))) raws.splice(i, 1);
  }
  // "no blog for now, we will add it later", "don't skip the blog": one point about the feature, not a page too
  for (let i = raws.length - 1; i >= 0; i--) {
    const r = raws[i];
    if (r.kind !== 'pages' || !raws.some((f) => f.kind === 'feature' && f.start <= r.start && r.end <= f.end)) continue;
    if (wanted.some((t) => overlaps(t, r)) || laterTail(text, r.end) !== null) raws.splice(i, 1);
  }
  for (const d of designRefs) {
    const q = text.slice(d.start, d.end);
    const statement = /^(?:like|references?)(?![\p{L}])/iu.test(q) ? `Design reference: ${q.replace(/^(?:like|references?(?:\s+(?:site|website))?(?:\s+is)?)\s*[-–:]?\s*/i, '')}` : `Design: ${cap(q)}`;
    raws.push({ kind: 'design', decision: 7, start: d.start, end: d.end, clause: d.clause, statement: statement.replace(/^Design: Design\s+/, 'Design: ') });
  }

  // "pages: home, catalogue, contact": the catalogue is a page there, not what is being built
  for (let i = raws.length - 1; i >= 0; i--) {
    const r = raws[i];
    if (r.kind === 'project' && !r.business && raws.some((l) => l.kind === 'pages' && /^Pages: .+,/.test(l.statement) && l.start <= r.start && r.end <= l.end)) raws.splice(i, 1);
  }

  // a one-page site: the gallery is a part of that page, not another page
  if (raws.some((r) => r.kind === 'pages' && r.statement === 'Single page')) {
    for (let i = raws.length - 1; i >= 0; i--) if (raws[i].kind === 'pages' && /^Pages: [^,]+$/.test(raws[i].statement)) raws.splice(i, 1);
  }

  // "Home, About, Gallery, Contact" is a list of pages: the gallery there is a page, not a separate feature
  const pageLists = raws.filter((r) => r.kind === 'pages' && /^Pages: .+,/.test(r.statement));
  for (let i = raws.length - 1; i >= 0; i--) {
    const r = raws[i];
    if (r.kind === 'feature' && r.name === 'Gallery' && pageLists.some((l) => overlaps(l, r))) raws.splice(i, 1);
  }

  // resolve labels, drop exact duplicates
  const resolved: { p: Point; raw: Raw; start: number; end: number }[] = [];
  for (const raw of raws) {
    const { p, ...span } = resolve(raw, text, vagueAll, wanted);
    if (resolved.some((r) => r.p.decision === p.decision && r.p.label === p.label && r.p.quote === p.quote && r.p.statement === p.statement)) continue;
    resolved.push({ p, raw, ...span });
  }
  carryNegation(resolved, sentences, text);
  for (const d of drops) {
    const decision = d.things.every((t) => t.page) ? 2 : 3;
    resolved.push({
      start: d.start, end: d.end,
      raw: { kind: 'feature', decision, start: d.start, end: d.end, statement: '', clause: { text: '', start: 0, end: 0 } },
      p: { id: '', label: 'Excluded', decision, statement: dropStatement(d), quote: text.slice(d.start, d.end), source: 'rule', drop: true },
    });
  }

  // "blog not required": the feature is out; the page of the same name is not a second point
  for (let i = resolved.length - 1; i >= 0; i--) {
    const r = resolved[i];
    if (r.p.label === 'Excluded' && r.p.decision === 2 && resolved.some((o) => o.p.label === 'Excluded' && o.p.decision === 3 && o.p.quote === r.p.quote)) resolved.splice(i, 1);
  }

  // a range with a stated maximum ("around 20-25k, can stretch to 30k") is one budget point
  for (const c of findBudgetCeilings(text)) {
    if (!sentences.some((s) => s.start <= c.start && c.end <= s.end)) continue;
    const at = resolved.findIndex((r) => r.p.decision === 5 && overlaps(r, c));
    for (let i = resolved.length - 1; i >= 0; i--) if (resolved[i].p.decision === 5 && overlaps(resolved[i], c)) resolved.splice(i, 1);
    const clause = { text: c.quote, start: c.start, end: c.end };
    const entry = { start: c.start, end: c.end, raw: { kind: 'budget' as const, decision: 5, start: c.start, end: c.end, statement: '', clause }, p: ceilingPoint(c) };
    resolved.splice(at < 0 ? resolved.length : at, 0, entry);
  }

  // contradictions: the same feature family both excluded and required ("no account to browse" + "must log in")
  const families = new Set(resolved.map((r) => r.raw.family).filter(Boolean));
  for (const fam of families) {
    const group = resolved.filter((r) => r.raw.family === fam);
    const neg = group.filter((r) => r.p.label === 'Excluded');
    const pos = group.filter((r) => r.p.label === 'Confirmed');
    if (!neg.length || !pos.length) continue;
    const name = group[0].raw.name ?? 'this feature';
    const question =
      fam === 'login'
        ? 'Can customers order as guests, or must they create an account (log in) before ordering?'
        : `The message says both yes and no about ${lowerFirst(name)}. Do you need it in this version?`;
    const reason = `The client says both yes and no about ${lowerFirst(name)}.`;
    for (const r of neg) {
      r.p.label = 'Unclear';
      r.p.sticky = true;
      r.p.statement = `${name}: said not needed`;
      r.p.reason = reason;
      r.p.question = question;
    }
    for (const r of pos) {
      const c = r.raw.clause;
      r.p.label = 'Unclear';
      r.p.sticky = true;
      r.p.quote = c.text;
      r.start = c.start;
      r.end = c.end;
      r.p.statement = `${name}: said required`;
      r.p.reason = reason;
      r.p.question = question;
    }
  }

  // a fact inside a question is not a requirement ("Is online booking possible?", "Do I need a website or
  // is Instagram enough?"); a polite request ("Can you make a website for my shop?") still is
  for (const r of resolved) {
    if (r.p.label !== 'Confirmed') continue;
    const sentence = sentences.find((sn) => sn.start <= r.start && r.end <= sn.end);
    if (!sentence || !/\?\s*$/.test(sentence.text) || REQUEST_START_RE.test(sentence.text)) continue;
    r.p.label = 'Unclear';
    r.p.reason = 'Asked as a question, not stated as a requirement.';
    r.p.question = `You asked "${sentence.text.trim()}" Should this be part of the project?`;
  }

  // two options for what is being built ("a website or an app"): the client has not decided
  for (const r of resolved) {
    if (r.p.label !== 'Confirmed' || r.raw.business || r.raw.kind !== 'project') continue;
    const options = matchesIn(text, r.raw.clause, PROJECT_RE);
    const pair = options.findIndex((o, i) => i > 0 && /(?<![\p{L}])or(?![\p{L}])/iu.test(text.slice(options[i - 1].end, o.start)));
    if (pair < 1) continue;
    const a = options[pair - 1];
    const b = options[pair];
    r.start = Math.min(r.start, a.start);
    r.end = Math.max(r.end, b.end);
    r.p.label = 'Unclear';
    r.p.quote = text.slice(r.start, r.end);
    r.p.statement = `Not decided: ${text.slice(a.start, a.end)} or ${text.slice(b.start, b.end)}`;
    r.p.reason = 'The client names two options for what to build.';
    r.p.question = `Which do you need: ${text.slice(a.start, a.end)} or ${text.slice(b.start, b.end)}? Or both?`;
  }

  // whole clause as quote and statement ("Add online table booking", "redesign our existing restaurant
  // website") when a short clause, or the part of it between "and"s, states exactly one feature or the
  // project and nothing else
  for (const r of resolved) {
    if (r.p.label !== 'Confirmed' || r.raw.business || (r.raw.kind !== 'feature' && r.raw.kind !== 'project')) continue;
    // a project with a stated purpose already has a good quote ("site for my bakery")
    if (r.raw.kind === 'project' && r.raw.statement !== r.raw.name) continue;
    const c = r.raw.clause;
    if (c.end <= c.start) continue;
    const candidates: { start: number; end: number }[] = [{ start: c.start, end: c.end }];
    // the part between "and" / "&" / "plus" that holds the point
    const sep = /\s+(?:and|&|\+|plus|as well as)\s+/gi;
    let segStart = c.start;
    for (const m of [...c.text.matchAll(sep), null]) {
      const segEnd = m ? c.start + m.index : c.end;
      if (segStart <= r.start && r.end <= segEnd) candidates.push({ start: segStart, end: segEnd });
      if (m) segStart = c.start + m.index + m[0].length;
    }
    for (const cand of candidates) {
      const lead = /^(?:(?:and|also|but|so|then|plus|please|now|actually|with\s+an?|with)\s+)*(?:(?:we|i)\s+)?(?:(?:am\s+|are\s+)?looking\s+(?:for|to\s+(?:get|build|have|make))\s+(?:an?\s+)?)?(?:(?:would\s+like|want|need|wish|plan)\s+(?:to\s+)?)?(?:(?:it\s+)?(?:should|must)\s+(?:have|include)\s+(?:a\s+|an\s+)?)?/i.exec(text.slice(cand.start, cand.end));
      const start = cand.start + (lead ? lead[0].length : 0);
      if (start > r.start) continue;
      const span = { start, end: cand.end };
      const quote = text.slice(start, cand.end);
      if (wordCount(quote) > 12 || wordCount(quote) < wordCount(r.p.quote) + 2) continue;
      // "WhatsApp button would be nice": a wish about the feature, so the quote stays the feature itself
      if (/(?<![\p{L}])(?:would|will)\s+be\s+(?:nice|good|great|helpful|useful)(?![\p{L}])/iu.test(quote)) continue;
      if (quote.split(/\s+/).some(isNegationWord) || negationAfter(text.slice(cand.end)) !== null) continue;
      // "call me or WhatsApp me": an either/or keeps the short quote
      if (/(?<![\p{L}])or(?![\p{L}])/iu.test(quote)) continue;
      if (matchesIn(text, { text: quote, ...span }, NON_ENGLISH_RE).length) continue;
      if (vagueAll.some((v) => overlaps(v, span)) || matchesIn(text, { text: quote, ...span }, HEDGE_RE).length) continue;
      if (resolved.some((o) => o !== r && overlaps({ start: o.start, end: o.end }, span))) continue;
      r.start = start;
      r.end = cand.end;
      r.p.quote = quote;
      r.p.statement = cap(quote);
      break;
    }
  }

  // feasibility: a very short deadline for a big job
  const bigSignals = [/\b(?:android|ios|mobile app)\b/i, /e-?commerce/i, /\bpayments?\b/i, /\badmin\b/i, /\btracking\b/i, /\b(?:login|log in|accounts?)\b/i, /\b(?:cart|checkout)\b/i]
    .filter((re) => re.test(sentences.map((s) => s.text).join(' '))).length;
  if (bigSignals >= 2) {
    const tight = resolved.find((r) => r.raw.kind === 'deadline' && r.p.label === 'Confirmed' && SHORT_DEADLINE_RE.test(r.p.quote));
    if (tight) {
      const when = stripDeadlineLead(tight.p.quote).replace(/^(?:by|before|on|until|till)\s+/i, '');
      resolved.push({
        start: tight.start,
        end: tight.end,
        raw: tight.raw,
        p: {
          id: '', label: 'Unclear', decision: 4, source: 'rule', sticky: true, warning: true,
          statement: 'Deadline looks very tight for this much work',
          quote: tight.p.quote,
          reason: 'This much work usually takes weeks, not days.',
          question: `Is ${when} a fixed date? If so, could we launch a smaller first version by then and add the rest later?`,
        },
      });
    }
  }

  // "also perhaps a tournament page": unsure, like "maybe"
  for (const s of sentences) {
    for (const h of matchesIn(text, s, PERHAPS_RE)) {
      const thing = unsureThing(text, h.end, s);
      if (!thing || resolved.some((r) => r.p.label === 'Unclear' && overlaps(r, { start: h.start, end: thing.end }))) continue;
      resolved.push({
        start: h.start, end: thing.end,
        raw: { kind: 'feature', decision: 3, start: h.start, end: thing.end, statement: '', clause: { text: '', start: 0, end: 0 } },
        p: {
          id: '', label: 'Unclear', decision: 3, source: 'rule', quote: text.slice(h.start, thing.end), statement: `${cap(thing.name)} (client is unsure)`,
          reason: 'The client sounds unsure ("perhaps"). Ask whether it is part of this job.', question: featureQuestion([thing.name]),
        },
      });
    }
  }

  // vague words: always added as Unclear unless already inside a point's quote
  for (const v of vagueAll) {
    if (resolved.some((r) => r.start <= v.start && v.end <= r.end && r.p.label !== 'Confirmed')) continue;
    // "Maybe 4-5 pages": a hedge right before an unclear value belongs to that value
    const next = v.group.key === 'scope' ? resolved.find((r) => r.p.label === 'Unclear' && r.start >= v.end && /^[ \t]+$/.test(text.slice(v.end, r.start))) : undefined;
    if (next) {
      next.start = v.start;
      next.p.quote = text.slice(next.start, next.end);
      continue;
    }
    // "maybe a loyalty card": the open question is about the loyalty card
    const maybe = v.phrase === 'maybe' ? unsureThing(text, v.end, sentences.find((s) => s.start <= v.start && v.end <= s.end)!) : null;
    if (maybe) {
      const quote = text.slice(v.start, maybe.end);
      resolved.push({
        start: v.start, end: maybe.end,
        raw: { kind: 'feature', decision: 3, start: v.start, end: maybe.end, statement: '', clause: { text: '', start: 0, end: 0 } },
        p: {
          id: '', label: 'Unclear', decision: 3, source: 'rule', quote, statement: `${cap(maybe.name)} (client is unsure)`,
          reason: 'The client sounds unsure ("maybe", "later"). Ask whether it is part of this job.', question: featureQuestion([maybe.name]),
        },
      });
      continue;
    }
    const decision = vagueDecision(v);
    resolved.push({
      start: v.start,
      end: v.end,
      raw: { kind: 'feature', decision, start: v.start, end: v.end, statement: '', clause: { text: '', start: 0, end: 0 } },
      p: {
        id: '', label: 'Unclear', decision, source: 'rule',
        statement: `${v.group.statement}: "${v.quote}"`,
        quote: v.quote,
        reason: v.group.reason,
        question: questionForVague(v, decision),
      },
    });
  }

  resolved.sort((a, b) => a.start - b.start || a.end - b.end);
  const points = resolved.map((r, i) => ({ ...r.p, quote: original(r), id: `r${i + 1}` }));
  return { points, ignored };

  /** The quote as the client typed it, when the rules read a copy with the spelling corrected. */
  function original(r: { p: Point; start: number; end: number }): string {
    if (text === clientText) return r.p.quote;
    const at = text.slice(r.start, r.end) === r.p.quote ? r.start : text.indexOf(r.p.quote);
    if (at < 0) return r.p.quote;
    const span = toOriginal(at, at + r.p.quote.length);
    return clientText.slice(span.start, span.end);
  }
}

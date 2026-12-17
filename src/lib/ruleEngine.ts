/**
 * Rule engine: finds Confirmed / Unclear / Excluded points in the client's text with no AI at all.
 * Pure functions only. Every point's quote is an exact slice of the client's text.
 */

import { getItem } from './checklist';
import { dropStatement, findDrops, laterTail, type Drop, type Thing } from './drops';
import { negationAfter, negationBefore, isNegationWord } from './negation';
import { cap, splitClauses, splitSentences, wordCount, type Piece } from './text';
import type { DecisionRef, Label, Point } from './types';
import { findVagueMatches, type VagueMatch } from './vagueWords';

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
  `(?:(online|e-?commerce|mobile|web|android|ios|business|personal|portfolio|wordpress|shopify|new)\\s+)?(landing page|(?:single|one)[\\s-]page(?:\\s+(?:website|site))?|event\\s+page|website|web site|web app|application(?!\\s+form)|app|site|portfolio|catalogue|catalog|store|shop)`,
);
const PURPOSE_STOP = new Set([
  'with', 'by', 'before', 'on', 'in', 'within', 'that', 'which', 'so', 'but', 'where', 'also', 'please', 'to',
  'should', 'will', 'must', 'is', 'are', 'asap', 'who', 'we', 'i', 'it', 'and', 'or', 'because', 'like',
]);
const PURPOSE_KEEP_AND = /^(?:android|ios)$/i;

const PAGE_COUNT_RE = wb(`(\\d+\\s*(?:-|–|to)\\s*\\d+|\\d+|${NUM_WORDS}|single)[\\s-]*pages?(?:r)?`);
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
  family?: string;
  /** Not a feature inside a clause about who sends the content ("we will send photos of our products"). */
  notInContent?: boolean;
}
const FEATURES: FeatureDef[] = [
  { re: 'whatsapp\\s+(?:me|us)\\s+to\\s+(?:book|order|enquire)', name: (m) => (/order/i.test(m) ? 'Orders' : /enquire/i.test(m) ? 'Enquiries' : 'Booking') + ' via WhatsApp' },
  { re: 'whatsapp\\s+(?:button|chat|link|icon)', name: () => 'WhatsApp button' },
  { re: '(?:contact|enquiry|inquiry|booking|order|feedback|registration|sign[\\s-]?up|admission|application)\\s+form', name: (m) => cap(m) },
  { re: 'whatsapp\\s+(?:me|us)', name: () => 'Contact via WhatsApp' },
  { re: 'pay\\s+(?:the\\s+|their\\s+)?(?:monthly\\s+|membership\\s+|class\\s+|course\\s+|school\\s+)?fees?(?:\\s+online)?|(?:fee|fees)\\s+payments?|online\\s+fee\\s+payments?', name: () => 'Online fee payment', family: 'payments' },
  { re: 'members?(?:hip)?\\s+(?:login|area|portal|plans?|cards?)|memberships?', name: () => 'Membership', family: 'login' },
  { re: '(?:class|batch|course)\\s+(?:timings?|schedules?|timetables?)|timetable', name: (m) => cap(m) },
  {
    re: '(?:table|room|class|appointment|slot|trial|demo)\\s+bookings?|(?:book|reserve)\\s+(?:a\\s+|an\\s+|your\\s+)?(?:free\\s+|trial\\s+|demo\\s+|first\\s+)?(?:table|room|class|slot|appointment|session|consultation|seat)s?|(?:free\\s+)?trial\\s+(?:class|session)(?:es|s)?',
    name: (m) => cap(m),
  },
  { re: 'cash\\s+on\\s+delivery|cod', name: () => 'Cash on delivery', family: 'cod' },
  {
    re: `pay\\s+(?:by|via|through|using|with)\\s+${PAY_METHOD}(?:\\s*(?:,|and|or|&|\\/)\\s*${PAY_METHOD})*|${PAY_METHOD}(?:\\s*(?:,|and|or|&|\\/)\\s*${PAY_METHOD})*\\s+payments?`,
    name: () => 'Online payments',
    family: 'payments',
  },
  { re: 'online\\s+payments?|payment\\s+gateway|pay\\s+online|payments?', name: () => 'Online payments', family: 'payments' },
  { re: 'customer\\s+(?:login|accounts?)|log\\s?in|sign\\s?in|sign\\s?up|accounts?|register', name: () => 'Customer login / accounts', family: 'login' },
  { re: 'shopping\\s+cart|cart|checkout', name: () => 'Shopping cart' },
  { re: 'delivery\\s+tracking|order\\s+tracking|track\\s+(?:the\\s+|their\\s+)?(?:orders?|deliver(?:y|ies))', name: (m) => cap(m) },
  { re: 'admin\\s+(?:panel|dashboard)|dashboard', name: () => 'Admin panel' },
  { re: 'buy\\s+online|online\\s+buying|online\\s+shopping|purchase\\s+online|sell\\s+online|online\\s+sales', name: () => 'Online buying', family: 'buying' },
  { re: 'online\\s+orders?|online\\s+ordering|order\\s+online|ordering|(?<!in\\s)orders?', name: () => 'Online orders', family: 'buying' },
  { re: 'enquiry|enquiries|inquiry|inquiries', name: () => 'Customers can send an enquiry' },
  { re: 'bookings?|appointments?|book(?!\\s+(?:stores?|shops?|stalls?))|reserve|reservations?', name: () => 'Booking' },
  // "photos of our studio" is a gallery; in a content clause ("we will send photos of our products") it is not
  { re: '(?:photo\\s+)?gallery|(?:photos?|pictures?|images?)\\s+of\\s+(?:our|my|the)\\s+[\\p{L}]+', name: () => 'Gallery', notInContent: true },
  { re: 'blog', name: () => 'Blog' },
  { re: 'live\\s+chat|chat', name: () => 'Chat' },
  { re: 'google\\s+maps?|location\\s+map|maps?', name: () => 'Map' },
  { re: 'products?\\s+list(?:ing)?|product\\s+catalog(?:ue)?', name: () => 'Product list' },
  { re: 'search', name: () => 'Search' },
  { re: 'newsletter', name: () => 'Newsletter' },
];
const FEATURE_RES = FEATURES.map((f) => ({ ...f, rx: wb(f.re) }));

/** The features a quote names, as comparable keys (the feature family, else its name): "Login wala kuch nahi chahiye" -> ["login"]. */
export function featureKeys(quote: string): string[] {
  const keys = new Set<string>();
  for (const def of FEATURE_RES) {
    for (const m of quote.matchAll(new RegExp(def.rx.source, 'giu'))) keys.add(def.family ?? def.name(m[0]).toLowerCase());
  }
  return [...keys];
}
const FEATURE_EXTEND_RE = /^\s+(?:should|will|must|to|that|which)\b/i;

const DATE_SRC = [
  `\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?(?:${MONTHS})\\.?(?:\\s+\\d{4})?`,
  `(?:${MONTHS})\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?(?:,?\\s+\\d{4})?`,
  // numeric dates: day/month ("10/01") or a full date with a year ("15.12.2026", "10-12-2026");
  // "1.5", "4-5" and "2.0" are amounts, ranges and versions, not dates
  `(?:0?[1-9]|[12]\\d|3[01])\\/(?:0?[1-9]|1[0-2])(?:\\/(?:\\d{4}|\\d{2}))?(?!\\s*(?:k|lakhs?|pages?)(?![\\p{L}]))`,
  `(?:0?[1-9]|[12]\\d|3[01])([.-])(?:0?[1-9]|1[0-2])\\1(?:\\d{4}|\\d{2})`,
  `(?:this|next|coming)\\s+(?:${WEEKDAYS}|week|weekend|month)`,
  `end\\s+of\\s+(?:the\\s+|this\\s+|next\\s+)?(?:week|month|${MONTHS})`,
  `tomorrow|today|tonight`,
  `(?:in|within)\\s+(?:\\d+|${NUM_WORDS}|a|a\\s+few|few|a\\s+couple\\s+of)\\s+(?:days?|weeks?|months?)`,
  `(?:by|before|until|till|in)\\s+(?:${MONTHS})`,
  `(?:by|before|until|till|on)\\s+(?:${WEEKDAYS})`,
].join('|');
const DATE_RE = wb(DATE_SRC);
const DEADLINE_PREFIX_RE = /(?:(?:go[\s-]live|be\s+live|live|launch(?:ed)?|ready|done|delivered|completed|finished|deadline(?:\s+is)?|due|needed|need\s+it|want\s+it|wanted)\s+)?(?:(?:by|before|on|until|till)\s+)?$/i;
const EVENT_RE = wb('event|wedding|opening|inauguration|sale|festival|fest|exhibition|party|function|conference|workshop|seminar|concert|annual\\s+day|sports\\s+day|day\\s+celebrations?|celebration|reunion|ceremony|competition|tournament|marathon');
/** "for our shop opening" after a date: up to 3 words, ending in an event word (checked with EVENT_RE). */
const DEADLINE_FOR_EVENT_RE = /^\s+for\s+(?:(?:our|my|the|his|her|their|a|an)\s+)?(?:[\p{L}'’-]+\s+){0,2}[\p{L}'’-]+/iu;
const SHORT_DEADLINE_RE = new RegExp(
  `\\b(?:today|tonight|tomorrow|this\\s+(?:week|weekend|${WEEKDAYS})|next\\s+(?:${WEEKDAYS})|(?:by|on|before)\\s+(?:${WEEKDAYS})|in\\s+(?:\\d|a|one|two|three|few|a\\s+few)\\s+days?|in\\s+(?:a|one|1)\\s+week)\\b`,
  'i',
);

const AMOUNT_RE = new RegExp(
  [
    `(?:₹|(?<![\\p{L}])rs\\.?|(?<![\\p{L}])inr)\\s?\\d[\\d,]*(?:\\.\\d+)?(?:\\s?(?:k|lakhs?)(?![\\p{L}]))?(?:\\s?-\\s?(?:₹|rs\\.?)?\\s?\\d[\\d,]*(?:\\s?(?:k|lakhs?)(?![\\p{L}]))?)?`,
    `(?<![\\p{L}\\p{N}])\\d[\\d,]*(?:\\.\\d+)?(?:\\s?-\\s?\\d[\\d,]*(?:\\.\\d+)?)?\\s?(?:k|lakhs?|rupees|rs\\.?|inr|\\/-)(?![\\p{L}])`,
  ].join('|'),
  'giu',
);
const BUDGET_WORD_RE = /(?<![\p{L}])(?:budget|cost|price|pay|spend|quote)(?![\p{L}])/iu;

const CONTENT_RE = /\b(?:(?:we|i|they|he|she|client|the client|(?:my|our|his|her|their)\s+[a-z]+|[A-Z][a-z]+)\s+(?:will|shall|can|would|'ll|’ll)|(?:we|i|they|he|she)['’]ll)\s+(?:send|provide|give|share|write|supply|handle|take|shoot|click|prepare|arrange|do)\s+(?:[\w'’-]+\s+){0,4}?(?:text|texts|content|photos?|images?|pictures?|logo|details|copy|information|info|material|materials|everything|videos?|menu|prices|product\s+list)\b|\b(?:text|content|photos?|images?|logo)\b.{0,30}\b(?:provided|sent|given|supplied)\s+by\b|\b(?:text|content|photos?|images?|pictures?|logo|details)\s+(?:main|mai|mein|hum|ham)\s+(?:bhej|de|send|provide)\w*/i;
// someone keeps the site up to date after launch: needs something that is maintained, not "handle product photos"
const MAINTAIN_RE =
  /\b[\p{L}]+\s+(?:will|would|can|'ll|’ll)\s+(?:update|manage|maintain|handle|edit)\s+(?:the\s+|our\s+|my\s+|all\s+)?(?:site|website|app|products?|stock|inventory|prices|menu|listings?|catalogue|catalog|content|blog|orders)(?!\s+(?:photos?|pictures?|images?|shoots?|descriptions?))\b/iu;
const SUPPORT_RE = wb('(?:monthly|yearly|annual|ongoing)\\s+(?:support|maintenance|updates)|(?:support|maintenance)\\s+for\\s+\\d+\\s+months?');
const APPROVAL_RE = wb(
  'approves?|approved\\s+by|approval|final\\s+(?:say|call|decision)|signs?\\s+off|sign-off|will\\s+decide|decides' +
    // "I'll decide everything", "I will finalise it myself"; not "I'll finalise the colours"
    "|(?:(?:will|shall)\\s+|['’]ll\\s+)(?:decide|finali[sz]e)(?=\\s*(?:$|[.,;!]|everything|it|all|myself))",
);
const REVISIONS_RE = wb(`(?:\\d+|${NUM_WORDS}|unlimited)\\s+(?:rounds?\\s+of\\s+)?(?:revisions?|changes|edits|corrections)|(?:\\d+|${NUM_WORDS})\\s+rounds?`);
const DOMAIN_RE = wb('(?:we|i)\\s+(?:already\\s+)?(?:have|own|bought)\\s+(?:a\\s+|the\\s+|our\\s+)?(?:domain|website\\s+address|hosting)|[\\w-]+\\.(?:co\\.in|com|in|org|net)');
const COLOURS = 'red|blue|green|yellow|orange|purple|pink|black|white|gold|golden|grey|gray|brown|maroon|navy|teal|beige|cream';
const SHADE = 'dark|light|navy|sky|royal|deep|bright|pastel|olive|off';
const ONE_COLOUR = `(?:(?:${SHADE})\\s+)?(?:${COLOURS})`;
const COLOUR_LIST = `${ONE_COLOUR}(?:(?:\\s*,\\s*(?:and\\s+)?|\\s+and\\s+|\\s*&\\s*)${ONE_COLOUR})*(?:\\s+(?:colou?rs?|theme|shades?|tones?|combination|scheme))?`;
/** A sentence that only names colours: "White and green.", "Mostly navy blue and white please." */
const COLOURS_ONLY_RE = new RegExp(
  `^(?:(?:mostly|mainly|use|in|with|(?:we|i)\\s+(?:like|want|prefer)|prefer|go\\s+with|something\\s+in)\\s+)*(${COLOUR_LIST})(?:\\s+(?:please|only|mostly))?[\\s.!]*$`,
  'iu',
);
/** A web address, also with newer endings ("cult.fit"). Only read as one after "like" or "similar to". */
const SITE = '(?!(?:this|that|it|these|those)\\.)(?:www\\.)?[\\p{L}\\d-]{2,}(?:\\.[a-z]{2,10}){1,2}';
/** A named site before "website": "the Nike", "Urban Company". Not "a booking website". */
const NAMED_SITE =
  "(?:the\\s+)?(?!(?:a|an|the|this|that|our|my|your|his|her|their|old|new|online|simple|small|business|booking|shopping|e-?commerce)\\s)[\\p{L}\\d'’&-]+(?:\\s+[\\p{L}\\d'’&-]+)?";
const SITE_WORD = '\\s+(?:website|web\\s+site|site|app|page)';
const LOOKS =
  '(?:(?:should|must|can|it|to|the|and|is|be)\\s+)*(?:look|looks|feel|design|style|theme|layout)(?:\\s+and\\s+feel)?(?:\\s+(?:should\\s+be|can\\s+be|is|be))?';
const SOMETHING = "something(?:(?:\\s+|\\s*,\\s*)(?!like|similar)[\\p{L}-]+){0,4}?\\s*,?";
const LIKE = '(?:(?:exactly|just|more|very|a\\s+bit|quite)\\s+)?(?:like|similar\\s+to)';
/**
 * A reference site for the look: "something like the cult.fit website, white and green", "design similar
 * to nykaa.com", "should look like the Nike website". "A website like Amazon" says what to build instead.
 */
const DESIGN_REF_RE = new RegExp(
  `(?<![\\p{L}\\p{N}])(?:(?:(?:${LOOKS}|${SOMETHING})\\s+)?${LIKE}\\s+(?:the\\s+)?${SITE}(?:${SITE_WORD})?|(?:${LOOKS}|${SOMETHING})\\s+${LIKE}\\s+${NAMED_SITE}${SITE_WORD})(?![\\p{L}\\p{N}])(?:(?:\\s*,\\s*|\\s+)(?:(?:but|in|with|mostly)\\s+)*${COLOUR_LIST}(?![\\p{L}]))?`,
  'giu',
);
const DESIGN_RE = wb(
  `(?:${COLOURS})(?:\\s*(?:and|&|,)\\s*(?:${COLOURS}))*\\s+(?:colou?rs?|theme|colou?r\\s+scheme)|(?:colou?rs?|theme|brand\\s+colou?rs?)\\s*(?:is|are|:|should\\s+be)\\s+(?:${COLOURS})(?:\\s*(?:and|&|,)\\s*(?:${COLOURS}))*|(?:dark|light|pastel|minimal|minimalist)\\s+(?:theme|mode|design|style|look|colou?rs?)`,
);
const LANGS = 'english|kannada|hindi|tamil|telugu|malayalam|marathi|bengali|gujarati|urdu|punjabi|odia|konkani|tulu';
const LANG_RE = wb(`(?:${LANGS})(?:(?:\\s*,\\s*|\\s+and\\s+|\\s*&\\s*)(?:${LANGS}))*`);

const HEDGE_RE = wb('maybe|later|perhaps|if\\s+possible|optional|might');
/** A question that is really a request: "Can you make a website for my shop?", "Please could you...". */
const REQUEST_START_RE = /^(?:(?:hi|hello|hey|sir|madam|ma'am|bro)[\s,!.]+)*(?:please\s+)?(?:can|could|will|would)\s+(?:you|u)\b|^please\b/i;
/** Common Kannada / Hindi words in mixed-language requests. Clauses with them keep the short English quote, so these words are never part of a Confirmed fact. */
const NON_ENGLISH_RE = wb(
  'namma|nanna|ondu|beku|bekku|maadi|madi|irli|idhe|ide|ge|alli|mujhe|muje|chahiye|chaiye|ke|liye|ka|ki|hai|hain|hona|hoga|apne|apna|apni|mera|meri|mere|hamara|hamare|hamari|aur|bhi|wala|wali|karo|kar|dena|dedo|chahte|chahta|chahti',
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
    ...q.matchAll(/(₹|(?<![\p{L}])rs\.?\s?|(?<![\p{L}])inr\s?)?(\d[\d,]*(?:\.\d+)?)\s?(k|lakhs?|l)?(?![\p{L}])(?:\s?(?:-|–|to)\s?(?:₹|rs\.?\s?)?(\d[\d,]*(?:\.\d+)?)\s?(k|lakhs?|l)?(?![\p{L}]))?/giu),
  ];
  // prefer a figure marked as money (₹, rs, k, lakh), else a number of at least 1,000
  const found = all.find((x) => x[1] || x[3] || x[5]) ?? all.find((x) => Number(x[2].replace(/,/g, '')) >= 1000);
  if (!found) return null;
  const m = [found[0], found[2], found[3], found[4], found[5]];
  const unit = (u?: string) => (!u ? 1 : /^k$/i.test(u) ? 1000 : 100000);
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

function questionForVague(v: VagueMatch, decision: DecisionRef): string {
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
      return `You said "${q}". What is the exact number, or a firm maximum?`;
    case 'quality':
      return `What does "${q}" mean for you, so we can both check it is done?`;
    case 'scope':
      return `"${q}" leaves the list open. What must be in the first version, and what can wait?`;
  }
}

/** Decision, reason, question and statement for a vague word, as the rules would show it. */
export function vagueDetails(v: VagueMatch): { decision: DecisionRef; reason: string; question: string; statement: string } {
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
  for (const m of quote.matchAll(new RegExp(PAGE_RUN_RE.source, 'giu'))) if (m[0].split(PAGE_SEP_RE).filter((x) => x.trim()).length >= 2) return true;
  return false;
}

function detectPages(text: string, sentence: Piece): Raw[] {
  const out: Raw[] = [];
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
  for (const { start, end, m } of matchesIn(text, sentence, PAGE_RUN_RE)) {
    if (out.some((o) => /^Pages:/.test(o.statement) && overlaps(o, { start, end }))) continue;
    const names = m[0].split(PAGE_SEP_RE).map((s) => s.trim()).filter(Boolean);
    if (names.length < 2) {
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
function featureSpans(text: string, clause: Piece, isContent = false): { start: number; end: number; def: FeatureDef }[] {
  const found: { start: number; end: number; def: FeatureDef }[] = [];
  for (const def of FEATURE_RES) {
    if (isContent && def.notInContent && !/gallery/i.test(clause.text)) continue;
    for (const { start, end } of matchesIn(text, clause, def.rx)) found.push({ start, end, def });
  }
  found.sort((a, b) => b.end - b.start - (a.end - a.start) || a.start - b.start);
  const kept: typeof found = [];
  for (const f of found) if (!kept.some((k) => overlaps(k, f))) kept.push(f);
  return kept;
}

const PAGE_WORD_NEXT_RE = /^\s+page(?![\p{L}])/iu;

/** Features and single pages ("contact page") a clause names, for finding what the client drops. */
function thingsIn(text: string, clause: Piece): Thing[] {
  const features: Thing[] = featureSpans(text, clause).map(({ start, end, def }) => ({ start, end, name: def.name(text.slice(start, end)) }));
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
    .replace(/^(?:go[\s-]live|be\s+live|live|launch(?:ed)?|ready|done|delivered|completed|finished|deadline(?:\s+is)?|due|needed|need\s+it|want\s+it|wanted)\s+/i, '')
    .trim();
}

function detectDates(text: string, clause: Piece): Raw[] {
  const out: Raw[] = [];
  for (const { start, end } of matchesIn(text, clause, DATE_RE)) {
    const before = text.slice(clause.start, start);
    const prefix = DEADLINE_PREFIX_RE.exec(before);
    const qStart = prefix ? start - prefix[0].length : start;
    const lead = prefix?.[0].trim().toLowerCase() ?? '';
    const dateText = text.slice(start, end).replace(/^(?:by|before|until|till|on|in)\s+/i, '');
    const eventMatch = matchesIn(text, clause, EVENT_RE).find((e) => e.end <= start);
    const isDeadlineLead = /live|launch|ready|done|deliver|complet|finish|deadline|due|need|want|by|before|until|till/.test(lead);
    if (eventMatch && !isDeadlineLead) {
      const gap = text.slice(eventMatch.end, qStart);
      const evStart = wordCount(gap) <= 2 ? eventMatch.start : qStart;
      const eventName = text.slice(eventMatch.start, eventMatch.end).toLowerCase();
      out.push({ kind: 'event', decision: 4, start: evStart, end, clause, statement: cap(`${eventName} on ${dateText}`) });
      out.push({
        kind: 'event', decision: 4, start, end, clause,
        statement: `Go-live date not stated (the ${eventName} is on ${dateText})`,
        fixed: {
          label: 'Unclear',
          reason: `The ${eventName} date is not the same as the go-live date. The page usually needs to be live before it.`,
          question: `Your ${eventName} is on ${dateText}. What date should it go live: a week before, or earlier?`,
        },
      });
      continue;
    }
    // "Launch on 1 Jan for our shop opening": the event behind the date is part of the quote
    const forEvent = DEADLINE_FOR_EVENT_RE.exec(text.slice(end, clause.end));
    const qEnd = forEvent && new RegExp(`(?:${EVENT_RE.source})$`, 'iu').test(forEvent[0]) ? end + forEvent[0].length : end;
    out.push({ kind: 'deadline', decision: 4, start: qStart, end: qEnd, clause, statement: '' });
  }
  return out;
}

function detectBudget(text: string, clause: Piece, sentence: Piece): Raw[] {
  return matchesIn(text, clause, AMOUNT_RE).map(({ start, end }) => {
    const before = text.slice(clause.start, start);
    const bw = BUDGET_WORD_RE.exec(before);
    // "under 10k", "up to ₹15,000", "max 20k": the limit word is part of the figure
    const limit = BUDGET_LIMIT_RE.exec(before);
    const amountStart = limit ? clause.start + limit.index : start;
    const qStart = bw && wordCount(before.slice(bw.index)) <= 5 ? Math.min(clause.start + bw.index, amountStart) : amountStart;
    const raw: Raw = { kind: 'budget', decision: 5, start: qStart, end, clause, statement: '' };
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
  for (const { start, end } of matchesIn(text, clause, DESIGN_RE)) {
    const q = text.slice(start, end);
    out.push({ kind: 'design', decision: 7, start, end, clause, statement: `Design: ${q}` });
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
  const negAt = raw.kind === 'deadline' || raw.kind === 'event' || isWanted ? null : negationBefore(text, start, 3);
  const negAfterLen = raw.kind === 'deadline' || raw.kind === 'event' ? null : negationAfter(text.slice(end));
  const clauseHasNeg = CLAUSE_KINDS.includes(raw.kind) && text.slice(start, end).split(/\s+/).some(isNegationWord);
  if (negAt === null && negAfterLen !== null) {
    // "Login is not required."
    label = 'Excluded';
    end += negAfterLen;
    statement = `No ${lowerFirst(raw.name ?? raw.statement)}`;
  } else if (negAt !== null) {
    label = 'Excluded';
    start = negAt;
    const tail = /^\s+(?:needed|required|necessary)\b/i.exec(text.slice(end));
    if (tail) end += tail[0].length;
    statement = `No ${lowerFirst(raw.name ?? raw.statement)}`;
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
        question = `Should ${lowerFirst(name)} be in the first version, or added later as a separate job?`;
      }
    }
  }

  const quote = text.slice(start, end);
  if (raw.kind === 'budget') statement = `Budget: ${quote.replace(/^(?:budget|cost|price|pay|spend|quote)\s*(?:is|of|:|will be)?\s*/i, '')}`;
  if (raw.kind === 'deadline') statement = `Deadline: ${stripDeadlineLead(quote)}`;
  if (label === 'Unclear' && raw.kind === 'budget' && !question) question = getItem(5).question;
  return { start, end, p: { id: '', label, decision: raw.decision, statement, quote, reason, question, source: 'rule' } };
}

// ---------------------------------------------------------------------------
// Main

export function runRules(clientText: string): RuleResult {
  const text = clientText;
  const ignored: string[] = [];
  const raws: Raw[] = [];
  const sentences = splitSentences(text).filter((s) => {
    if (INJECTION_RE.test(s.text)) {
      ignored.push(s.text);
      return false;
    }
    return true;
  });
  // reference sites and colours answer the design question, also after "something like"
  const designRefs = sentences.flatMap((s) => {
    const refs = matchesIn(text, s, DESIGN_REF_RE).map(({ start, end }) => ({ start, end, clause: s }));
    const only = COLOURS_ONLY_RE.exec(s.text);
    const at = only ? s.start + only[0].indexOf(only[1]) : 0;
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
    const statement = /^like\s/i.test(q) ? `Design reference: ${q.replace(/^like\s+/i, '')}` : `Design: ${cap(q)}`;
    raws.push({ kind: 'design', decision: 7, start: d.start, end: d.end, clause: d.clause, statement });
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
  for (const d of drops) {
    const decision = d.things.every((t) => t.page) ? 2 : 3;
    resolved.push({
      start: d.start, end: d.end,
      raw: { kind: 'feature', decision, start: d.start, end: d.end, statement: '', clause: { text: '', start: 0, end: 0 } },
      p: { id: '', label: 'Excluded', decision, statement: dropStatement(d), quote: text.slice(d.start, d.end), source: 'rule', drop: true },
    });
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
    if (r.p.label !== 'Confirmed' || r.raw.kind !== 'project') continue;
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
    if (r.p.label !== 'Confirmed' || (r.raw.kind !== 'feature' && r.raw.kind !== 'project')) continue;
    // a project with a stated purpose already has a good quote ("site for my bakery")
    if (r.raw.kind === 'project' && r.raw.statement !== r.raw.name) continue;
    const c = r.raw.clause;
    if (c.end <= c.start) continue;
    const candidates: { start: number; end: number }[] = [{ start: c.start, end: c.end }];
    // the part between "and" / "&" / "plus" that holds the point
    const sep = /\s+(?:and|&|plus|as well as)\s+/gi;
    let segStart = c.start;
    for (const m of [...c.text.matchAll(sep), null]) {
      const segEnd = m ? c.start + m.index : c.end;
      if (segStart <= r.start && r.end <= segEnd) candidates.push({ start: segStart, end: segEnd });
      if (m) segStart = c.start + m.index + m[0].length;
    }
    for (const cand of candidates) {
      const lead = /^(?:(?:and|also|but|so|then|plus|please)\s+)*(?:(?:we|i)\s+)?(?:(?:would\s+like|want|need|wish|plan)\s+(?:to\s+)?)?(?:(?:it\s+)?(?:should|must)\s+(?:have|include)\s+(?:a\s+|an\s+)?)?/i.exec(text.slice(cand.start, cand.end));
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
  const points = resolved.map((r, i) => ({ ...r.p, id: `r${i + 1}` }));
  return { points, ignored };
}

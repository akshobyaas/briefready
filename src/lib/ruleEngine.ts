/**
 * Rule engine: finds Confirmed / Unclear / Excluded points in the client's text with no AI at all.
 * Pure functions only. Every point's quote is an exact slice of the client's text.
 */

import { getItem } from './checklist';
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
  `(?:(online|e-?commerce|mobile|web|android|ios|business|personal|portfolio|wordpress|shopify|new)\\s+)?(landing page|website|web site|web app|app|site|portfolio|catalogue|catalog|store|shop)`,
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

interface FeatureDef {
  re: string;
  name: (m: string) => string;
  family?: string;
}
const FEATURES: FeatureDef[] = [
  { re: 'whatsapp\\s+(?:me|us)\\s+to\\s+(?:book|order|enquire)', name: (m) => (/order/i.test(m) ? 'Orders' : /enquire/i.test(m) ? 'Enquiries' : 'Booking') + ' via WhatsApp' },
  { re: 'whatsapp\\s+(?:button|chat|link|icon)', name: () => 'WhatsApp button' },
  { re: '(?:contact|enquiry|inquiry|booking|order|feedback)\\s+form', name: (m) => cap(m) },
  { re: 'online\\s+payments?|payment\\s+gateway|pay\\s+online|payments?', name: () => 'Online payments', family: 'payments' },
  { re: 'customer\\s+(?:login|accounts?)|log\\s?in|sign\\s?in|sign\\s?up|accounts?|register', name: () => 'Customer login / accounts', family: 'login' },
  { re: 'shopping\\s+cart|cart|checkout', name: () => 'Shopping cart' },
  { re: 'delivery\\s+tracking|order\\s+tracking|track\\s+(?:the\\s+|their\\s+)?(?:orders?|deliver(?:y|ies))', name: (m) => cap(m) },
  { re: 'admin\\s+(?:panel|dashboard)|dashboard', name: () => 'Admin panel' },
  { re: 'buy\\s+online|online\\s+buying|online\\s+shopping|purchase\\s+online|sell\\s+online|online\\s+sales', name: () => 'Online buying', family: 'buying' },
  { re: 'online\\s+orders?|online\\s+ordering|order\\s+online|ordering|(?<!in\\s)orders?', name: () => 'Online orders', family: 'buying' },
  { re: 'enquiry|enquiries|inquiry|inquiries', name: () => 'Customers can send an enquiry' },
  { re: 'bookings?|appointments?', name: () => 'Booking' },
  { re: 'blog', name: () => 'Blog' },
  { re: 'live\\s+chat|chat', name: () => 'Chat' },
  { re: 'google\\s+maps?|location\\s+map|maps?', name: () => 'Map' },
  { re: 'products?\\s+list(?:ing)?|product\\s+catalog(?:ue)?', name: () => 'Product list' },
  { re: 'search', name: () => 'Search' },
  { re: 'newsletter', name: () => 'Newsletter' },
];
const FEATURE_RES = FEATURES.map((f) => ({ ...f, rx: wb(f.re) }));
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
const EVENT_RE = wb('event|wedding|opening|inauguration|sale|festival|exhibition|party|function|conference|workshop|seminar|concert');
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

const CONTENT_RE = /\b(?:we|i|they|he|she|client|the client|my team|our team|[A-Z][a-z]+)\s+(?:will|shall|can|would|'ll|’ll)\s+(?:send|provide|give|share|write|supply)\b|\b(?:text|content|photos?|images?|logo)\b.{0,30}\b(?:provided|sent|given|supplied)\s+by\b/i;
const MAINTAIN_RE = /\b[\p{L}]+\s+(?:will|would|can|'ll|’ll)\s+(?:update|manage|maintain|handle|edit)\b/iu;
const SUPPORT_RE = wb('(?:monthly|yearly|annual|ongoing)\\s+(?:support|maintenance|updates)|(?:support|maintenance)\\s+for\\s+\\d+\\s+months?');
const APPROVAL_RE = wb('approves?|approved\\s+by|approval|final\\s+say|signs?\\s+off|sign-off|will\\s+decide|decides');
const REVISIONS_RE = wb(`(?:\\d+|${NUM_WORDS}|unlimited)\\s+(?:rounds?\\s+of\\s+)?(?:revisions?|changes|edits|corrections)|(?:\\d+|${NUM_WORDS})\\s+rounds?`);
const DOMAIN_RE = wb('(?:we|i)\\s+(?:already\\s+)?(?:have|own|bought)\\s+(?:a\\s+|the\\s+|our\\s+)?(?:domain|website\\s+address|hosting)|[\\w-]+\\.(?:co\\.in|com|in|org|net)');
const COLOURS = 'red|blue|green|yellow|orange|purple|pink|black|white|gold|golden|grey|gray|brown|maroon|navy|teal|beige|cream';
const DESIGN_RE = wb(
  `(?:${COLOURS})(?:\\s*(?:and|&|,)\\s*(?:${COLOURS}))*\\s+(?:colou?rs?|theme|colou?r\\s+scheme)|(?:colou?rs?|theme|brand\\s+colou?rs?)\\s*(?:is|are|:|should\\s+be)\\s+(?:${COLOURS})(?:\\s*(?:and|&|,)\\s*(?:${COLOURS}))*|like\\s+[\\w-]+\\.(?:com|in)`,
);
const LANGS = 'english|kannada|hindi|tamil|telugu|malayalam|marathi|bengali|gujarati|urdu|punjabi|odia|konkani|tulu';
const LANG_RE = wb(`(?:${LANGS})(?:(?:\\s*,\\s*|\\s+and\\s+|\\s*&\\s*)(?:${LANGS}))*`);

const HEDGE_RE = wb('maybe|later|perhaps|if\\s+possible|optional|might');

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

function questionForVague(v: VagueMatch, decision: DecisionRef): string {
  const q = v.quote;
  switch (v.group.key) {
    case 'time':
      return getItem(4).question;
    case 'look':
      return getItem(7).question;
    case 'comparison':
      return `"${q}" can mean a lot. Which parts do you actually need: product listing, search, cart, online payments, customer accounts, delivery tracking?`;
    case 'money':
      return getItem(5).question;
    case 'size':
      if (decision === 2) return getItem(2).question;
      if (decision === 5) return `You said "${q}". Is that a firm maximum, or is there some room?`;
      return `You said "${q}". What is the exact number, or a firm maximum?`;
    case 'quality':
      return `What does "${q}" mean for you, so we can both check it is done?`;
    case 'scope':
      return `"${q}" leaves the list open. What must be in the first version, and what can wait?`;
  }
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
  }
  for (const { start, end, m } of matchesIn(text, sentence, PAGE_RUN_RE)) {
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

function detectFeatures(text: string, clause: Piece): Raw[] {
  const found: { start: number; end: number; def: FeatureDef }[] = [];
  for (const def of FEATURE_RES) {
    for (const { start, end } of matchesIn(text, clause, def.rx)) found.push({ start, end, def });
  }
  found.sort((a, b) => b.end - b.start - (a.end - a.start) || a.start - b.start);
  const kept: typeof found = [];
  for (const f of found) if (!kept.some((k) => overlaps(k, f))) kept.push(f);
  return kept.map(({ start, end, def }) => {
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
    out.push({ kind: 'deadline', decision: 4, start: qStart, end, clause, statement: '' });
  }
  return out;
}

function detectBudget(text: string, clause: Piece): Raw[] {
  return matchesIn(text, clause, AMOUNT_RE).map(({ start, end }) => {
    const before = text.slice(clause.start, start);
    const bw = BUDGET_WORD_RE.exec(before);
    const qStart = bw && wordCount(before.slice(bw.index)) <= 5 ? clause.start + bw.index : start;
    return { kind: 'budget' as const, decision: 5, start: qStart, end, clause, statement: '' };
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
  if (APPROVAL_RE.test(clause.text)) out.push(wholeClause('approval', 8, clause, text));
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
    out.push({ kind: 'design', decision: 7, start, end, clause, statement: /^like\s/i.test(q) ? `Design reference: ${q.replace(/^like\s+/i, '')}` : `Design: ${q}` });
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

function resolve(raw: Raw, text: string, vague: VagueMatch[]): { p: Point; start: number; end: number } {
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

  const negAt = raw.kind === 'deadline' || raw.kind === 'event' ? null : negationBefore(text, start, 3);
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
  const vagueAll = findVagueMatches(text).filter((v) => sentences.some((s) => v.start >= s.start && v.end <= s.end));

  for (const sentence of sentences) {
    const clauses = splitClauses(text, sentence);
    const contentSentence = clauses.some((c) => CONTENT_RE.test(c.text));
    if (!contentSentence) raws.push(...detectPages(text, sentence));
    for (const clause of clauses) {
      const isContent = CONTENT_RE.test(clause.text);
      raws.push(...detectProject(text, clause, vagueAll));
      raws.push(...detectFeatures(text, clause));
      if (!isContent) raws.push(...detectDates(text, clause));
      raws.push(...detectBudget(text, clause));
      raws.push(...detectClauseFacts(text, clause));
    }
  }

  // resolve labels, drop exact duplicates
  const resolved: { p: Point; raw: Raw; start: number; end: number }[] = [];
  for (const raw of raws) {
    const { p, ...span } = resolve(raw, text, vagueAll);
    if (resolved.some((r) => r.p.decision === p.decision && r.p.label === p.label && r.p.quote === p.quote && r.p.statement === p.statement)) continue;
    resolved.push({ p, raw, ...span });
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

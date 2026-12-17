/**
 * Client replies: find numbered answers ("1. 5 pages 2. under 10k"), and analyse one reply with the
 * same pipeline as the first request (rules, then the verified AI points). Pure functions.
 *
 * A numbered answer is matched to the question with that number in the snapshot of questions sent.
 * The rules read every answer on its own; only an answer the rules find nothing in is read in the
 * light of its question ("2. 5" to the pages question means 5 pages).
 */

import { analyzeRulesOnly, analyzeWithAi, buildAnalysis, hasDate } from './analyze';
import { namesOtherAmount, namesOtherDate, parseAmounts } from './ruleEngine';
import { getItem, saysNotSettled } from './checklist';
import { isNegationWord } from './negation';
import { findVagueMatches } from './vagueWords';
import { findQuote } from './normalize';
import { cap } from './text';
import { finishPoint, getTemplate } from './finishLines';
import { splitSentences } from './text';
import type { Analysis, DecisionRef, Point } from './types';

export const MAX_REPLIES = 5;

/** One question as it was sent to the client, in order. */
export interface SentQuestion {
  text: string;
  /** Checklist decision the question is about, or null for a question the user typed. */
  decision: DecisionRef | null;
  /** The Unclear point the question was asked about, if any. */
  pointId?: string;
  /** A finish-line question: the template key (see finishLines.ts). */
  finish?: string;
}

export interface NumberedAnswer {
  /** 1-based number the client wrote. */
  n: number;
  /** Where the marker ("2. ") starts and ends. */
  markerStart: number;
  markerEnd: number;
  /** The answer text after the marker, up to the next marker. */
  start: number;
  end: number;
}

// "1. ", "2) ", "3: " at the start or after a space or new line; the number must be followed by a space
const MARKER_RE = /(?<![^\s])(\d{1,2})[.):](?:[ \t]+|(?=\r?\n)|$)/g;

/**
 * The numbered answers in a reply, or null when it is not numbered. Numbers must run 1, 2, 3... in
 * order; at least two are needed, unless only one question was sent.
 */
export function parseNumbered(text: string, questionCount: number): NumberedAnswer[] | null {
  if (questionCount < 1) return null;
  const found: { n: number; start: number; end: number }[] = [];
  let expect = 1;
  for (const m of text.matchAll(MARKER_RE)) {
    const n = Number(m[1]);
    if (n !== expect) continue;
    // "1." must open the reply or a line, after at most a short greeting ("Hi! 1. ...")
    if (n === 1) {
      const before = text.slice(0, m.index);
      const lineStart = before.lastIndexOf('\n');
      const lead = before.slice(lineStart + 1);
      if (lead.trim().split(/\s+/).filter(Boolean).length > 3) continue;
    }
    found.push({ n, start: m.index, end: m.index + m[0].length });
    expect++;
  }
  if (found.length < 2 && !(found.length === 1 && questionCount === 1)) return null;
  return found.map((f, i) => {
    const next = found[i + 1];
    let end = next ? next.start : text.length;
    while (end > f.end && /\s/.test(text[end - 1])) end--;
    return { n: f.n, markerStart: f.start, markerEnd: f.end, start: f.end, end };
  });
}

/**
 * The reply with every answer marker replaced by a line break and spaces (same length), so each
 * answer is read as its own line and every quote is still an exact slice of the reply.
 */
export function blankMarkers(text: string, answers: NumberedAnswer[]): string {
  let out = text;
  for (const a of answers) {
    const len = a.markerEnd - a.markerStart;
    out = out.slice(0, a.markerStart) + '\n' + ' '.repeat(len - 1) + out.slice(a.markerEnd);
  }
  return out;
}

const YES_NO_RE = /^(?:yes|yeah|yep|yup|ok|okay|sure|fine|haan|ha|hmm|no|nope|nah)[\s.!]*$/i;
const UNSURE_RE = /^(?:not\s+sure|don'?t\s+know|dont\s+know|no\s+idea|will\s+(?:tell|confirm|let\s+you\s+know|check)|let\s+me\s+(?:check|think)|pata\s+nahi|gottilla|(?:you|u)\s+(?:can\s+|only\s+)?(?:decide|suggest|tell|choose|pick)|(?:it(?:'?s|\s+is)?\s+)?(?:up\s+to\s+(?:you|u)|depends)|whatever|as\s+(?:per\s+)?(?:you|u)r?(?![\p{L}])|(?:(?:we\s+)?(?:can|will|shall)\s+|let['’]?s\s+)?(?:discuss|talk)|any(?:thing)?\s+(?:is\s+)?(?:fine|ok))/iu;
const HAS_NUMBER_RE = /\d|(?<![\p{L}])(?:one|two|three|four|five|six|seven|eight|nine|ten|single|once|twice|unlimited)(?![\p{L}])/iu;

/** Budget, deadline, pages and revisions are settled only by a value: an amount, a date, a number. */
function hasValue(decision: number, quote: string): boolean {
  if (decision === 5) return parseAmounts(quote) !== null && !namesOtherAmount(quote);
  if (decision === 4) return hasDate(quote) && !namesOtherDate(quote);
  if (decision === 2 || decision === 9) return HAS_NUMBER_RE.test(quote);
  return true;
}
const NUMBER_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, single: 1 };

/**
 * A point for a numbered answer the rules found nothing in, read in the light of its question.
 * Short "yes"/"no", "not sure" and answers with a negative word stay Unclear: the client did not
 * clearly pick an option.
 */
/** An answer about the look: a site or link, a colour, a style or design word, or "like ...". */
const DESIGN_ANSWER_RE =
  /(?<![\p{L}])(?:design|colou?rs?|theme|style|look|looks|feel|font|fonts|layout|like|similar|minimal|dark|light|bright|pastel|calm|elegant|red|blue|green|yellow|orange|purple|pink|black|white|gold|golden|grey|gray|brown|maroon|navy|teal|beige|cream|site|sites|website|websites|instagram|pinterest)(?![\p{L}])|https?:\/\/|www\.|\w\.(?:com|in|org|net)\b/iu;

export function interpretAnswer(text: string, a: NumberedAnswer, q: SentQuestion): Point | null {
  const raw = text.slice(a.start, a.end);
  const lead = raw.length - raw.trimStart().length;
  const quote = raw.trim().replace(/[\s.,;:!]+$/, '');
  if (!/[\p{L}\p{N}]/u.test(quote)) return null;
  const start = a.start + lead;
  // a finish-line question: a clear answer confirms that finish line
  if (q.finish && getTemplate(q.finish)) {
    if (YES_NO_RE.test(quote) || UNSURE_RE.test(quote) || saysNotSettled(quote) || quote.split(/\s+/).some(isNegationWord)) return null;
    return finishPoint(q.finish, text.slice(start, start + quote.length), `f${a.n}`, a.n);
  }
  if (typeof q.decision !== 'number') return null;
  const base = { id: `n${a.n}`, decision: q.decision, quote: text.slice(start, start + quote.length), source: 'rule' as const, answer: a.n };
  const item = getItem(q.decision);
  if (YES_NO_RE.test(quote)) {
    const settled = answerYesNo(/^(?:no|nope|nah)/i.test(quote), q, base);
    if (settled) return settled;
    return {
      ...base, label: 'Unclear', statement: `${item.short}: "${quote}"`,
      reason: 'A yes or no to a question with options. Check which option the client means.', question: q.text,
    };
  }
  if (UNSURE_RE.test(quote) || saysNotSettled(quote)) {
    return { ...base, label: 'Unclear', statement: `${item.short}: not decided yet`, reason: 'The client has not decided yet.', question: q.text };
  }
  if (quote.split(/\s+/).some(isNegationWord)) {
    return {
      ...base, label: 'Unclear', statement: `${item.short}: "${quote}"`,
      reason: 'The answer has a negative word, so check exactly what the client means.', question: q.text,
    };
  }
  // the design question asks for example sites or a look: "Me only" does not answer it
  if (q.decision === 7 && !DESIGN_ANSWER_RE.test(quote)) {
    return {
      ...base, label: 'Unclear', statement: `${item.short}: "${quote}"`,
      reason: 'This answer does not name a site, colour or style, so it may be about a different question.', question: q.text,
    };
  }
  const num = /^(\d{1,6}|one|two|three|four|five|six|seven|eight|nine|ten|single)$/i.exec(quote)?.[1].toLowerCase();
  const n = num ? (NUMBER_WORDS[num] ?? Number(num)) : null;
  let statement = cap(quote);
  if (n !== null) {
    if (q.decision === 2 && n <= 50) statement = n === 1 ? 'Single page' : `${n} pages`;
    else if (q.decision === 5 && n >= 500) statement = `Budget: ₹${n.toLocaleString('en-IN')}`;
    else if (q.decision === 9 && n <= 10) statement = `${n} round${n === 1 ? '' : 's'} of revisions`;
    else return { ...base, label: 'Unclear', statement: `${item.short}: "${quote}"`, reason: 'Just a number. Check what it refers to.', question: q.text };
  }
  if (n === null && !hasValue(q.decision, quote)) {
    return { ...base, label: 'Unclear', statement: `${item.short}: "${quote}"`, reason: 'This answer does not give a clear value. Ask again.', question: q.text };
  }
  return { ...base, label: 'Confirmed', statement };
}

/** "yes" or "no" to a question that names one thing ("So 3 pages: home, classes, contact?") is a clear answer. */
function answerYesNo(no: boolean, q: SentQuestion, base: Pick<Point, 'id' | 'decision' | 'quote' | 'source' | 'answer'>): Point | null {
  const pages = /^So (\d+ pages?: .+)\?$/.exec(q.text);
  if (pages && !no) return { ...base, label: 'Confirmed', statement: pages[1] };
  // one feature only: "no" to "the blog and the chat" may be about either
  const feature = /^Do you want (?:the )?((?:(?! and ).)+) in the first version\?$/.exec(q.text);
  if (feature) return no ? { ...base, label: 'Excluded', statement: `No ${feature[1]}` } : { ...base, label: 'Confirmed', statement: cap(feature[1]) };
  return null;
}

/** "Me only": who approves, when that was asked. */
const ME_ONLY_RE = /^(?:only\s+me|me\s+only|just\s+me|myself|me\s+alone|only\s+i)$/i;

/**
 * "2. Something like Amazon" under the design question is a reference for the look, not a comparison of
 * features: the first sentence of the answer settles Design.
 */
function designReference(text: string, a: NumberedAnswer, q: SentQuestion, points: Point[]): Point[] {
  if (q.decision !== 7 || points.some((p) => p.answer === a.n && p.decision === 7 && p.label === 'Confirmed')) return points;
  const s = splitSentences(text.slice(a.start, a.end))[0];
  if (!s || !findVagueMatches(s.text).some((v) => v.group.key === 'comparison')) return points;
  const extra = interpretAnswer(text, { ...a, start: a.start + s.start, end: a.start + s.end }, q);
  if (extra?.label !== 'Confirmed') return points;
  return [...points.filter((p) => !(p.answer === a.n && s.text.toLowerCase().includes(p.quote.toLowerCase()))), extra];
}

export interface ReplyAnalysis {
  analysis: Analysis;
  /** AI points removed by the evidence check. */
  dropped: Point[];
  numbered: boolean;
}

/**
 * Analyse one client reply. `aiPoints` are the AI's points for the reply (null: rules only). Every
 * quote is from the reply. Points inside a numbered answer carry its number in `answer`.
 */
export function analyzeReply(text: string, sent: SentQuestion[], aiPoints: Point[] | null): ReplyAnalysis {
  const answers = parseNumbered(text, sent.length);
  const work = answers ? blankMarkers(text, answers) : text;
  let analysis: Analysis;
  let dropped: Point[] = [];
  if (aiPoints) ({ analysis, dropped } = analyzeWithAi(work, aiPoints));
  else analysis = analyzeRulesOnly(work);
  if (answers) {
    let points = analysis.points.map((p) => {
      const s = findQuote(work, p.quote);
      const a = s && answers.find((x) => x.start <= s.start && s.end <= x.end);
      return a ? { ...p, answer: a.n } : p;
    });
    for (const a of answers) {
      const q = sent[a.n - 1];
      if (q) points = designReference(work, a, q, points);
      // finish-line answers always count; other answers only when the rules found nothing in them
      if (!q || (!q.finish && points.some((p) => p.answer === a.n))) continue;
      const extra = interpretAnswer(work, a, q);
      if (extra) points.push(extra);
    }
    analysis = buildAnalysis(work, points, analysis.ignored, analysis.mode);
  }
  // "Me only." on its own names the approver when that was asked, unless it answers another numbered question
  if (sent.some((q) => q.decision === 8) && !analysis.points.some((p) => p.decision === 8)) {
    const bare = (t: string) => t.replace(/[\s.!]+$/, '');
    const s = splitSentences(work).find((x) => ME_ONLY_RE.test(bare(x.text)) && !answers?.some((a) => !work.slice(a.start, x.start).trim() && a.start <= x.start));
    if (s) analysis = buildAnalysis(work, [...analysis.points, { id: 'me8', label: 'Confirmed', decision: 8, statement: cap(s.text), quote: bare(s.text), source: 'rule' }], analysis.ignored, analysis.mode);
  }
  // free-text answers to finish-line questions that were sent ("name, phone and message, to my email")
  const answered = new Set(analysis.points.map((p) => p.finish).filter(Boolean));
  const extra: Point[] = [];
  for (const q of sent) {
    const t = q.finish ? getTemplate(q.finish) : undefined;
    if (!t?.answer || answered.has(t.key)) continue;
    for (const s of splitSentences(work)) {
      const m = t.answer.exec(s.text);
      if (!m) continue;
      const quote = m[0].trim().replace(/[\s.,;:!]+$/, '');
      if (quote.split(/\s+/).some(isNegationWord) || /\?\s*$/.test(s.text)) continue;
      extra.push(finishPoint(t.key, quote, `fx-${t.key}`));
      answered.add(t.key);
      break;
    }
  }
  if (extra.length) analysis = { ...analysis, points: [...analysis.points, ...extra] };
  // show the reply as the client wrote it; quotes never include the blanked markers
  return { analysis: { ...analysis, clientText: text }, dropped, numbered: !!answers };
}

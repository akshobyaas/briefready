/**
 * Merge AI points (already verified) with rule points, work out the status of each checklist
 * decision, readiness, and the prioritised client questions.
 */

import { CHECKLIST, coveringKeyword, getItem, isCovered, mentionedQuestion, saysNotSettled } from './checklist';
import { verifyPoints } from './evidence';
import { hasDropWord, namesNothing } from './drops';
import { fixTypos } from './typos';
import { findQuote, normalize } from './normalize';
import { hasNativeScript, isNegationWord, readable } from './negation';
import { sameFeature } from './sameThing';
import {
  amountCount, budgetQuestion, ceilingPoint, featureKeys, featureNames, featureQuestion, findBudgetCeilings, isEventDate, isStyleReference, parseAmounts, runRules, unsureName,
  settlesPages, vagueDetails,
} from './ruleEngine';
import { findVagueMatches } from './vagueWords';
import type { Analysis, DecisionState, Point, Question } from './types';

/**
 * Merge verified AI points with rule points. AI points come first. A rule point is skipped only
 * when a point with the same label and decision already contains its quote.
 */
export function mergePoints(aiPoints: Point[], rulePoints: Point[]): Point[] {
  const merged: Point[] = [...aiPoints];
  for (const rp of rulePoints) {
    const rq = normalize(rp.quote);
    // a rule point is a duplicate when an existing point has the same label and decision and its
    // quote contains the rule's quote. For Unclear (vague-word) points the existing quote must also be
    // about as short ("It should be affordable" covers "affordable"), so a vague word the AI folded into a
    // long sentence is still flagged on its own, with its own reason and question.
    const rWords = rq.split(' ').length;
    const dup = merged.some((p) => {
      if (p.label !== rp.label || p.decision !== rp.decision) return false;
      const q = normalize(p.quote);
      if (!q.includes(rq)) return false;
      return rp.label !== 'Unclear' || q.split(' ').length <= rWords + 3;
    });
    if (!dup || rp.sticky) merged.push(rp);
  }
  return merged.map((p, i) => ({ ...p, id: p.id || `p${i + 1}` }));
}

export function computeDecisions(points: Point[], clientText: string): DecisionState[] {
  return CHECKLIST.map((item) => {
    const mine = points.filter((p) => p.decision === item.id);
    let status: DecisionState['status'];
    // what the business is does not say what to build
    const onlyBusiness = item.id === 1 && mine.length > 0 && mine.every((p) => p.business);
    if (mine.some((p) => p.label === 'Unclear')) status = 'unclear';
    else if (onlyBusiness) status = isCovered(1, clientText) ? 'mentioned' : 'missing';
    // pages: only a count or a list of pages settles it; one mentioned page ("a gallery") does not
    else if (item.id === 2 && mine.length) status = mine.some((p) => p.label === 'Confirmed' && (settlesPages(p.quote) || settlesPages(p.statement))) ? 'settled' : 'mentioned';
    else if (mine.some((p) => p.label === 'Confirmed' || p.label === 'Excluded')) status = 'settled';
    else if (isCovered(item.id, clientText)) status = 'mentioned';
    else status = 'missing';
    return { item, status, points: mine };
  });
}

/** Which of two duplicate Unclear points to keep: special rule checks, then rule points, then AI. */
const keepRank = (p: Point) => (p.sticky ? 0 : p.source === 'rule' ? 1 : 2);

/**
 * Remove duplicate Unclear points: two Unclear points for the same checklist decision whose quotes
 * overlap in the client's text are one finding, so only one is kept (see keepRank). The order of the
 * remaining points is unchanged.
 */
export function dedupeUnclear(points: Point[], clientText: string): Point[] {
  const spanOf = (p: Point) => findQuote(clientText, p.quote);
  const overlap = (a: Point, b: Point) => {
    const sa = spanOf(a);
    const sb = spanOf(b);
    if (sa && sb) return sa.start < sb.end && sb.start < sa.end;
    const qa = normalize(a.quote);
    const qb = normalize(b.quote);
    return qa.includes(qb) || qb.includes(qa);
  };
  const dropped = new Set<Point>();
  const unclear = points.filter((p) => p.label === 'Unclear');
  for (let i = 0; i < unclear.length; i++) {
    for (let j = i + 1; j < unclear.length; j++) {
      const a = unclear[i];
      const b = unclear[j];
      if (dropped.has(a) || dropped.has(b) || a.decision !== b.decision || !overlap(a, b)) continue;
      // keep the better one; on a tie keep the earlier one
      dropped.add(keepRank(b) < keepRank(a) ? a : b);
    }
  }
  return points.filter((p) => !dropped.has(p));
}

const OFFERS: [key: string, name: string][] = [
  ['contact form', 'contact form'], ['whatsapp', 'WhatsApp button'], ['booking', 'booking'], ['payments', 'online payments'], ['login', 'customer login'],
];

/** The general features question, without anything the client already asked for or ruled out. */
export function openFeatureQuestion(points: Point[]): string {
  const known = new Set(points.filter((p) => p.label !== 'Unclear').flatMap((p) => featureKeys(readable(p))));
  const left = OFFERS.filter(([key]) => !known.has(key)).map(([, name]) => name);
  if (left.length === OFFERS.length) return getItem(3).question;
  return left.length > 1 ? `Which of these do you need: ${left.join(', ')}?` : 'Which other features do you need, if any?';
}

/** The question for one unsure AI feature point: about that feature, never the general list. */
function unsureFeature(p: Point): Point {
  const other = unsureName(readable(p));
  const known = [...new Set(featureNames(readable(p)))];
  const names = known.length || !other ? known : [other.charAt(0).toUpperCase() + other.slice(1)];
  if (names.length) return { ...p, statement: `${names.join(' and ')} (client is unsure)`, question: featureQuestion(names) };
  return { ...p, question: `You mentioned "${p.quote.trim().replace(/[\s.,;:!?]+$/, '')}". What exactly do you need there?` };
}

/**
 * Questions for Unclear points, for decisions mentioned but not settled, and for Missing decisions.
 * Blockers first; then Unclear, mentioned, Missing; then checklist order. One per decision; at most `limit`.
 */
export function buildQuestions(points: Point[], decisions: DecisionState[], limit = 5, clientText = ''): Question[] {
  const qs: Question[] = [];
  const seen = new Set<string>();
  const add = (q: Question) => {
    const key = normalize(q.text);
    if (seen.has(key)) return;
    seen.add(key);
    qs.push(q);
  };
  // several unsure features ("maybe a blog", "maybe chat") are one question that names them all
  const nameOf = (p: Point) => /^(.*) \(client is unsure\)$/.exec(p.statement)?.[1] ?? '';
  const unsure = points.filter((p) => p.label === 'Unclear' && p.decision === 3 && nameOf(p));
  // special rule checks (contradiction, tight deadline) first, so theirs is the question kept
  for (const p of [...points].sort((a, b) => Number(!!b.sticky) - Number(!!a.sticky))) {
    if (p.label !== 'Unclear' || !p.question) continue;
    const blocker = typeof p.decision === 'number' && p.decision <= 5;
    const text = p.decision === 3 && unsure.length > 1 && unsure.includes(p) ? featureQuestion(unsure.map(nameOf)) : p.question;
    add({ id: `q-${p.id}`, text, decision: p.decision, blocker, kind: 'unclear', pointId: p.id });
  }
  for (const d of decisions) {
    if (d.status === 'mentioned')
      add({ id: `q-n${d.item.id}`, text: d.item.id === 3 ? openFeatureQuestion(points) : mentionedQuestion(d.item.id, clientText), decision: d.item.id, blocker: d.item.blocker, kind: 'mentioned' });
    if (d.status === 'missing') add({ id: `q-m${d.item.id}`, text: d.item.id === 3 ? openFeatureQuestion(points) : d.item.question, decision: d.item.id, blocker: d.item.blocker, kind: 'missing' });
  }
  const order = (q: Question) => (typeof q.decision === 'number' ? q.decision : 13);
  // blockers first; within each, Unclear (the client said something vague), then mentioned, then Missing; then checklist order
  const kindRank = (q: Question) => (q.kind === 'unclear' ? 0 : q.kind === 'mentioned' ? 1 : 2);
  qs.sort((a, b) => Number(b.blocker) - Number(a.blocker) || kindRank(a) - kindRank(b) || order(a) - order(b));
  // at most one question per decision
  const asked = new Set<string>();
  const picked: Question[] = [];
  for (const q of qs) {
    const key = String(q.decision);
    if (asked.has(key)) continue;
    asked.add(key);
    picked.push(q);
  }
  return picked.slice(0, limit);
}

/**
 * Final safety rule: Excluded always wins over Confirmed. A Confirmed point is removed when its quote lies
 * inside an Excluded point's quote ("Login" inside "Login wala kuch nahi chahiye"), or when it names the
 * same feature as an Excluded point.
 */
export function excludedWins(points: Point[], clientText: string): Point[] {
  const excluded = points.filter((p) => p.label === 'Excluded');
  if (!excluded.length) return points;
  const spans = excluded.map((e) => findQuote(clientText, e.quote)).filter((s) => s !== null);
  const excludedFeatures = new Set(excluded.flatMap((e) => featureKeys(e.quote)));
  return points.filter((p) => {
    if (p.label !== 'Confirmed') return true;
    const s = findQuote(clientText, p.quote);
    if (s && spans.some((e) => e.start <= s.start && s.end <= e.end)) return false;
    // same feature: only for feature points, so "online store" is not removed by "no online payments"
    if (p.decision === 3 && (featureKeys(p.quote).some((k) => excludedFeatures.has(k)) || excluded.some((e) => e.drop && sameFeature(e, p)))) return false;
    return true;
  });
}

const inr = (n: number) => `₹${n.toLocaleString('en-IN')}`;

/**
 * Two different budgets in one message ("Budget 15k ... we can spend 25k") are never both Confirmed:
 * each becomes Unclear with "Which is final: ₹15,000 or ₹25,000?".
 */
export function twoBudgets(points: Point[]): Point[] {
  const figures = new Map<string, string>();
  for (const p of points) {
    if (p.label !== 'Confirmed' || p.decision !== 5) continue;
    const a = parseAmounts(p.quote);
    if (a) figures.set(a.join('-'), a.length === 2 ? `${inr(a[0])}–${a[1].toLocaleString('en-IN')}` : inr(a[0]));
  }
  if (figures.size < 2) return points;
  const [x, y] = [...figures.values()];
  const question = `Which is final: ${x} or ${y}?`;
  return points.map((p) =>
    p.label === 'Confirmed' && p.decision === 5 && parseAmounts(p.quote)
      ? { ...p, label: 'Unclear' as const, sticky: true, statement: `Budget: two different figures (${p.quote})`, reason: 'Two different budgets in one message.', question }
      : p,
  );
}

/**
 * A range with a stated maximum ("around 20-25k, can stretch to 30k if needed") is one budget point:
 * every budget point (AI or rule) inside it is replaced by the single rule point for the whole phrase.
 */
export function oneCeilingBudget(points: Point[], clientText: string): Point[] {
  let out = points;
  for (const c of findBudgetCeilings(clientText)) {
    const inside = (p: Point) => {
      if (p.decision !== 5) return false;
      const s = findQuote(clientText, p.quote);
      return !!s && s.start < c.end && c.start < s.end;
    };
    const at = out.findIndex(inside);
    if (at < 0) continue;
    const keep = ceilingPoint(c, out[at].id);
    out = out.flatMap((p, i) => (i === at ? [keep] : inside(p) ? [] : [p]));
  }
  return out;
}

/**
 * Look and feel is one question: several Unclear design points ("modern" ... "nice design") become one,
 * quoting the words from the first to the last when they are in one sentence, else the first.
 */
export function oneDesignPoint(points: Point[], clientText: string): Point[] {
  const design = points.filter((p) => p.label === 'Unclear' && p.decision === 7 && !p.sticky);
  if (design.length < 2) return points;
  const first = design[0];
  const spans = design.map((p) => findQuote(clientText, p.quote));
  let quote = first.quote;
  if (spans.every((s) => s)) {
    const start = Math.min(...spans.map((s) => s!.start));
    const end = Math.max(...spans.map((s) => s!.end));
    const span = clientText.slice(start, end);
    if (!/[.!?\n]\s/.test(span) && span.split(/\s+/).length <= 12) quote = span;
  }
  const words = [...new Set(design.map((p) => /"([^"]+)"/.exec(p.statement)?.[1] ?? p.quote))];
  const merged: Point = { ...first, quote, statement: `Look and feel is a matter of taste: ${words.map((w) => `"${w}"`).join(', ')}` };
  return points.flatMap((p) => (p === first ? [merged] : design.includes(p) ? [] : [p]));
}

export function buildAnalysis(clientText: string, allPoints: Point[], ignored: string[], mode: Analysis['mode']): Analysis {
  const points = oneDesignPoint(dedupeUnclear(twoBudgets(oneCeilingBudget(excludedWins(allPoints, clientText), clientText)), clientText), clientText);
  const decisions = computeDecisions(points, clientText);
  const missing = decisions.filter((d) => d.status === 'missing').map((d) => d.item);
  const settledCount = decisions.filter((d) => d.status === 'settled').length;
  const ready = decisions.filter((d) => d.item.blocker).every((d) => d.status === 'settled');
  return {
    clientText,
    points,
    decisions,
    missing,
    settledCount,
    ready,
    // a request ready to quote needs only a short list of remaining questions
    questions: buildQuestions(points, decisions, ready ? 3 : 5, clientText),
    ignored,
    mode,
  };
}

export interface AiAnalysis {
  analysis: Analysis;
  /** AI points removed because their quote is not in the client's words (or sits in ignored text). */
  dropped: Point[];
}

/**
 * Full analysis with AI points: every AI point goes through the evidence checker; points quoting
 * text that looked like instructions to the tool, or saying something is not decided yet, are
 * dropped; then rule points are merged in.
 */
export function analyzeWithAi(clientText: string, aiPoints: Point[]): AiAnalysis {
  const { points: rulePoints, ignored } = runRules(clientText);
  const settled = settledByRules(rulePoints, clientText);
  const { kept, dropped } = verifyPoints(
    aiPoints.filter((p) => !settled(p)),
    clientText,
  );
  const ignoredNorm = ignored.map(normalize);
  const safe: Point[] = [];
  for (const k of kept) {
    // budgets are in ₹: never ask about currency, and ask about a stated figure the same way the rules do
    let p = { ...k };
    // "We have a cricket turf near Electronic City" is the business; what to build is still to be asked
    if (p.label === 'Confirmed' && p.decision === 1 && !coveringKeyword(1, fixTypos(readable(p)).text) && !isStyleReference(p.quote)) p = { ...p, business: true };
    // "like X website" says how it should look: design, whatever the AI filed it under
    // a feature the client does not want, filed under "other": Features
    if (p.label === 'Excluded' && p.decision === 'other' && featureKeys(p.quote).length) p = { ...p, decision: 3 };
    if (p.decision !== 7 && isStyleReference(p.quote) && !findVagueMatches(p.quote).some((v) => v.group.key === 'comparison')) p = { ...p, decision: 7, statement: `Design reference: ${p.quote}` };
    const aboutCurrency = /currenc|\b(?:usd|eur|dollars?|euros?)\b/i.test(p.question ?? '');
    // replace the AI's question when it asks about currency, or when the quote has one figure (a range
    // counts once); with two figures ("40-50k but my partner says 30k max") the AI's own question is kept
    if (p.label === 'Unclear' && p.decision === 5 && (aboutCurrency || amountCount(p.quote) <= 1)) p.question = budgetQuestion(readable(p));
    // the checklist's own question when there is one (AI wording drifted: "Which year's Diwali?"); AI
    // wording only for points the checklist does not cover, and for budgets with two figures
    else if (p.label === 'Unclear' && p.decision === 3) p = unsureFeature(p);
    else if (p.label === 'Unclear' && typeof p.decision === 'number' && p.decision !== 5) p.question = getItem(p.decision).question;
    else if (p.label === 'Unclear' && aboutCurrency) p.question = undefined;
    const q = normalize(p.quote);
    // quoting ignored instructions, or "budget not discussed" (that decision stays Missing), or an
    // "Excluded" point that only says something is not there yet ("We don't have a logo yet"): that is
    // something to ask about, not something the client does not want
    const notYet = p.label === 'Excluded' && /(?<![\p{L}])yet(?![\p{L}])/iu.test(p.quote);
    // "drop option" cut out of "pickup and drop option": an exclusion names what is not wanted
    const noName = p.label === 'Excluded' && !hasNativeScript(p.quote) && namesNothing(p.quote) && namesNothing(p.statement);
    const at = findQuote(clientText, p.quote);
    // "Excluded" needs the client's own negative word: "Just a catalogue" does not say "no ordering"
    // (in another script the AI is taken at its word)
    const unsaidExclusion = p.label === 'Excluded' && !hasNativeScript(p.quote) && !(at ? hasDropWord(clientText, at) : hasDropWord(p.quote)) && !p.quote.split(/\s+/).some(isNegationWord) && !/(?<![\p{L}])mat(?![\p{L}])/iu.test(p.quote);
    if (ignoredNorm.some((s) => s.includes(q) || q.includes(s)) || saysNotSettled(p.quote) || notYet || noName || unsaidExclusion) {
      dropped.push(p);
      continue;
    }
    // decisions 8-12 only with their own keywords: "My sister will handle product photos" is content (6),
    // not support (12)
    const placed = placeAiPoint(p);
    if (placed) safe.push(placed);
    else dropped.push(p);
  }
  // the brief is built from Confirmed points only, so a rule's Unclear flag (vague word, "maybe",
  // contradiction, event date that is not a go-live date) beats an AI Confirmed or Excluded point
  // that quotes the same words for the same decision
  const flags = rulePoints.filter((r) => r.label === 'Unclear' && !r.warning).map((r) => ({ decision: r.decision, q: normalize(r.quote) }));
  // filter the AI points before merging, so a rule point that duplicates a removed AI point is kept
  const events = rulePoints.filter((r) => /^Go-live date not stated/.test(r.statement)).map((r) => findQuote(clientText, r.quote));
  // the event date is one open question: the AI's points about the same event, or a "need site before that", are left out
  const sameEvent = (p: Point) => {
    if (!events.length || (p.decision !== 4 && p.decision !== 'other')) return false;
    const s = findQuote(clientText, p.quote);
    if (s && events.some((e) => e && e.start <= s.start && s.end <= e.end)) return true;
    if (isEventDate(p.quote)) return true;
    return p.decision === 4 && !hasNativeScript(p.quote) && !hasDate(p.quote) && !findVagueMatches(p.quote).length;
  };
  const aiKept = safe.filter((p) => {
    if (sameEvent(p)) return false;
    // an AI Unclear point that only re-flags a concrete value the rules confirmed
    if (isRedundantAiUnclear(p, rulePoints)) return false;
    if (p.label === 'Unclear') return true;
    const q = normalize(p.quote);
    return !flags.some((f) => f.decision === p.decision && (q.includes(f.q) || f.q.includes(q)));
  });
  // an AI Confirmed point with a vague word ("Around 30 products to start", "SEO friendly") is Unclear
  const aiReady = aiKept.map((kept) => {
    let p = kept;
    if (p.label !== 'Confirmed') return p;
    if (p.decision === 4 && addsToDate(p)) p = { ...p, statement: `Deadline: ${p.quote.trim().replace(/[\s.,;:!]+$/, '')}` };
    // "before Rakhi", "by the festival season": no date in it, so it is asked about
    if (p.decision === 4 && !hasDate(readable(p))) {
      return { ...p, label: 'Unclear' as const, reason: 'No actual date. Ask for the date and the event behind it.', question: getItem(4).question };
    }
    const vague = findVagueMatches(p.quote);
    if (!vague.length) return p;
    const d = vagueDetails(vague[0]);
    return { ...p, label: 'Unclear' as const, reason: d.reason, question: d.question };
  });
  const points = mergePoints(aiReady, rulePoints);
  const split = points.filter((p) => !isSplitAiUnclear(p, points, clientText));
  const merged = absorbRuleUnclear(split, clientText);
  return { analysis: buildAnalysis(clientText, withBooking(oneDecisionPerQuote(merged)), ignored, 'ai'), dropped };
}

/**
 * Where the rules settle something on their own: a dropped feature ("skip the gallery for now, we will add
 * it later"), a reference site for the design, who approves. An AI point about the same words is left out,
 * so it can never re-confirm the dropped feature, file the reference site under Project, or ask about "later".
 */
function settledByRules(rulePoints: Point[], clientText: string): (p: Point) => boolean {
  const words = (q: string) => q.split(/\s+/).length;
  const spans = rulePoints
    .filter((r) => r.drop || (r.label === 'Confirmed' && (r.decision === 7 || r.decision === 8)))
    .flatMap((r) => {
      const s = findQuote(clientText, r.quote);
      return s ? [{ ...s, words: words(r.quote), drop: !!r.drop }] : [];
    });
  const business = rulePoints.filter((r) => r.business).map((r) => findQuote(clientText, r.quote));
  const goLive = rulePoints.some((r) => r.label === 'Confirmed' && /^Deadline:/.test(r.statement)) && !rulePoints.some((r) => r.label === 'Unclear' && r.decision === 4);
  const design = rulePoints.filter((r) => r.label === 'Confirmed' && r.decision === 7).map((r) => findQuote(clientText, r.quote));
  const dropped = new Set(rulePoints.filter((r) => r.drop).flatMap((r) => featureKeys(r.quote)));
  const notWanted = rulePoints.filter((r) => r.label === 'Excluded' && r.decision === 3).map((r) => ({ at: findQuote(clientText, r.quote), keys: featureKeys(r.quote) }));
  return (p) => {
    const keys = featureKeys(p.quote);
    // "payment hata do, sirf WhatsApp pe order lenge" is only about the payments: the rules' shorter quote says so
    if (p.label === 'Excluded') {
      const at = findQuote(clientText, p.quote);
      const inside = notWanted.filter((r) => at && r.at && r.at.start < at.end && at.start < r.at.end);
      if (inside.length && keys.some((k) => !inside.some((r) => r.keys.includes(k)))) return true;
    }
    const onlyDropped = keys.every((k) => dropped.has(k));
    if (p.decision === 3 && keys.length && onlyDropped) return true;
    const s = findQuote(clientText, p.quote);
    const touches = (o: { start: number; end: number } | null) => !!s && !!o && s.start < o.end && o.start < s.end;
    // the business in other words; what is being built ("a website for my cafe") is another point
    if ((p.decision === 1 || p.decision === 'other') && business.some(touches) && !coveringKeyword(1, p.quote)) return true;
    // the go-live date is stated: the event date is not an open question
    if (p.decision === 4 && p.label === 'Unclear' && goLive && isEventDate(p.quote)) return true;
    // the same look twice
    if ((p.decision === 7 || isStyleReference(p.quote)) && design.some(touches)) return true;
    return (
      !!s &&
      spans.some((r) => {
        if (r.drop && !onlyDropped) return false;
        return (r.start <= s.start && s.end <= r.end) || (s.start <= r.start && r.end <= s.end && words(p.quote) <= r.words + 4);
      })
    );
  };
}

/**
 * An AI point for decisions 8-12 (approval, revisions, done, domain/hosting, support) must contain that
 * decision's own keywords. Otherwise it moves to the one other decision (2-12) whose keywords it has, or
 * is dropped (null). Decision 1's keywords ("website", "site") are in almost every sentence, so it is
 * never a target.
 */
export function placeAiPoint(p: Point): Point | null {
  if (typeof p.decision !== 'number' || p.decision < 8) return p;
  // the keywords are English: a quote in another script is taken as the AI filed it
  if (coveringKeyword(p.decision, p.quote) || hasNativeScript(p.quote)) return p;
  const targets = CHECKLIST.filter((c) => c.id >= 2 && c.id !== p.decision && coveringKeyword(c.id, p.quote));
  if (targets.length !== 1) return null;
  const moved: Point = { ...p, decision: targets[0].id };
  if (moved.label === 'Unclear' && !moved.question) moved.question = targets[0].question;
  return moved;
}

/**
 * "A website where patients book slots" filed only under Project: the booking is also a feature, with its own
 * line in the brief and its own finish line.
 */
function withBooking(points: Point[]): Point[] {
  const books = (p: Point) => featureKeys(readable(p)).includes('booking');
  if (points.some((p) => p.decision === 3 && books(p))) return points;
  const from = points.find((p) => p.label === 'Confirmed' && !p.business && (p.decision === 1 || p.decision === 'other') && books(p));
  return from ? [...points, { ...from, id: `${from.id}-booking`, decision: 3, statement: 'Booking' }] : points;
}

/**
 * Merge an AI Unclear point (including one softened from Confirmed because its quote has a vague word)
 * with the one rule Unclear point inside its quote, so the same words are not flagged twice:
 * - normally one finding with the AI's longer quote and the rule's decision, reason and question
 *   ("Around 30 products to start", asked about "Around 30 products");
 * - if the AI quote also covers a Confirmed fact ("Full e-commerce app ... admin panel"), the rule's
 *   short point is kept instead, so confirmed facts are not shown as unclear.
 */
function absorbRuleUnclear(points: Point[], clientText: string): Point[] {
  const gone = new Set<Point>();
  const spanOf = (p: Point) => findQuote(clientText, p.quote);
  const out = points.map((p) => {
    if (p.source !== 'ai' || p.label !== 'Unclear' || gone.has(p)) return p;
    const span = spanOf(p);
    if (!span) return p;
    const inside = points.filter((r) => {
      if (r === p || r.source !== 'rule' || r.label !== 'Unclear' || r.warning || gone.has(r)) return false;
      const rs = spanOf(r);
      return !!rs && span.start <= rs.start && rs.end <= span.end;
    });
    if (inside.length !== 1) return p;
    const r = inside[0];
    const coversConfirmed = points.some((c) => {
      if (c.label !== 'Confirmed') return false;
      const cs = spanOf(c);
      return !!cs && cs.start < span.end && span.start < cs.end;
    });
    if (coversConfirmed) {
      gone.add(p);
      return p;
    }
    gone.add(r);
    return { ...p, decision: r.decision, statement: r.statement, reason: r.reason, question: r.question, sticky: r.sticky };
  });
  return out.filter((p) => !gone.has(p));
}

/**
 * One quote never settles two different decisions, or shows as both Confirmed and Unclear:
 * - a Confirmed point is dropped when an Unclear point (not a side warning) has the same quote;
 * - when Confirmed/Excluded points with the same quote name different decisions, only the decisions whose
 *   keywords are in the quote keep it (if none has, the first point is kept);
 * - exact duplicates (same label, decision and quote) are kept once.
 */
export function oneDecisionPerQuote(points: Point[]): Point[] {
  const key = (p: Point) => normalize(p.quote).replace(/[\s.,;:!?]+$/, '');
  const unclearQuotes = new Set(points.filter((p) => p.label === 'Unclear' && !p.warning).map(key));
  const out = points.filter((p) => p.label !== 'Confirmed' || !unclearQuotes.has(key(p)));
  const settling = out.filter((p) => p.label !== 'Unclear');
  const drop = new Set<Point>();
  const byQuote = new Map<string, Point[]>();
  for (const p of settling) byQuote.set(key(p), [...(byQuote.get(key(p)) ?? []), p]);
  for (const group of byQuote.values()) {
    const seen = new Set<string>();
    for (const p of group) {
      const k = `${p.label}|${p.decision}`;
      if (seen.has(k)) drop.add(p);
      seen.add(k);
    }
    const rest = group.filter((p) => !drop.has(p));
    if (new Set(rest.map((p) => String(p.decision))).size < 2) continue;
    const fits = rest.filter((p) => typeof p.decision !== 'number' || coveringKeyword(p.decision, p.quote));
    const keep = fits.length ? fits : rest.slice(0, 1);
    for (const p of rest) if (!keep.includes(p)) drop.add(p);
  }
  return out.filter((p) => !drop.has(p));
}

const MONTHS = 'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?';
const WEEKDAYS = 'monday|tuesday|wednesday|thursday|friday|saturday|sunday';
const NUMS = '\\d+|one|two|three|four|five|six|seven|eight|nine|ten|a';
/** A concrete value: a date, a duration ("2 weeks"), a ₹ amount or a page count. */
const CONCRETE_RE = new RegExp(
  [
    `\\b\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?(?:${MONTHS})\\b`,
    `\\b(?:${MONTHS})\\.?\\s+\\d{1,2}\\b`,
    `\\b(?:0?[1-9]|[12]\\d|3[01])\\/(?:0?[1-9]|1[0-2])\\b`,
    `\\b(?:0?[1-9]|[12]\\d|3[01])([.-])(?:0?[1-9]|1[0-2])\\1\\d{2,4}\\b`,
    `\\b(?:this|next|by|on|before)\\s+(?:${WEEKDAYS})\\b`,
    `\\b(?:${NUMS})\\s+(?:days?|weeks?|months?)\\b`,
    `(?:₹|\\brs\\.?|\\binr)\\s?\\d|\\b\\d[\\d,.]*\\s?(?:k|lakhs?|rupees|hazaa?r|hajaa?r|thousand|saa?vira)\\b`,
    `\\b(?:\\d+|one|two|three|four|five|six|seven|eight|nine|ten|single)[\\s-]*pages?\\b`,
  ].join('|'),
  'i',
);

const DATE_WORD_RE = new RegExp(
  `\\d|(?<![\\p{L}])(?:${MONTHS}|${WEEKDAYS}|today|tonight|tomorrow|christmas|new\\s+year|(?:${NUMS})\\s+(?:days?|weeks?|months?)|(?:this|end\\s+of(?:\\s+the)?|next)\\s+(?:week|weekend|month|year)|no\\s+(?:rush|hurry|deadline)|flexible|any\\s?time)(?![\\p{L}])`,
  'iu',
);
/** True when the AI's line names a month or year the client did not write ("by the 10th" -> "the 10th of the current month"). */
function addsToDate(p: Point): boolean {
  if (hasNativeScript(p.quote)) return false;
  const short = (w: string) => w.toLowerCase().replace(/\s+/g, ' ').replace(/^(?:the )?(?:current|this) /, 'this ').slice(0, /^\d|\s/.test(w) ? undefined : 3);
  const parts = (t: string) => [...t.matchAll(new RegExp(`(?<![\\p{L}])(?:${MONTHS})(?![\\p{L}])|(?<!\\d)20\\d\\d(?!\\d)|(?<![\\p{L}])(?:current|this|next|same)\\s+(?:month|year|week)(?![\\p{L}])`, 'giu'))].map((m) => short(m[0]));
  const said = parts(p.quote);
  // "10/01" or "15-12-2026" holds the month as a number
  if (/\d\s*[/.-]\s*\d/.test(p.quote)) return false;
  return parts(p.statement).some((w) => !said.includes(w));
}

/** True when a deadline names a date, a duration, or says there is none. */
export const hasDate = (text: string) => DATE_WORD_RE.test(text);

/** True when the quote holds a concrete value: a date, a duration, a ₹ amount or a page count. */
export function hasConcreteValue(quote: string): boolean {
  return CONCRETE_RE.test(quote);
}

/**
 * An AI Unclear point that only re-flags what a rule already confirmed with a concrete value
 * ("Want it in 2 weeks" marked Unclear because no event was named). It is dropped when:
 * - a rule Confirmed point for the same decision quotes (nearly) the same words,
 * - that rule quote holds a concrete value (date, duration, ₹ amount, page count),
 * - the AI quote has no vague word and no negation,
 * - and the rules found no contradiction for that decision.
 */
export function isRedundantAiUnclear(p: Point, rulePoints: Point[]): boolean {
  if (p.source !== 'ai' || p.label !== 'Unclear') return false;
  if (findVagueMatches(p.quote).length) return false;
  // "no", "not", "isn't", "without"... (this also covers "is not needed")
  if (p.quote.split(/\s+/).some(isNegationWord)) return false;
  if (rulePoints.some((r) => r.sticky && !r.warning && r.decision === p.decision)) return false;
  const q = normalize(p.quote).replace(/[.,;:!?]+$/, '');
  return rulePoints.some((r) => {
    if (r.label !== 'Confirmed' || r.decision !== p.decision || !hasConcreteValue(r.quote)) return false;
    const rq = normalize(r.quote).replace(/[.,;:!?]+$/, '');
    if (!(q.includes(rq) || rq.includes(q))) return false;
    return Math.abs(q.split(' ').length - rq.split(' ').length) <= 2;
  });
}

/**
 * An AI Unclear point whose quote is already fully explained by other points ("Simple site for my
 * yoga classes" marked Unclear because of "Simple"). It is dropped only when:
 * - its quote has a vague word, and every vague word has its own Unclear point inside the quote,
 * - every other word of the quote is covered by a Confirmed point for the same decision,
 * - the quote has no negation, and the rules found no contradiction for that decision.
 */
export function isSplitAiUnclear(p: Point, points: Point[], clientText: string): boolean {
  if (p.source !== 'ai' || p.label !== 'Unclear') return false;
  if (!findVagueMatches(p.quote).length) return false;
  if (p.quote.split(/\s+/).some(isNegationWord)) return false;
  if (points.some((r) => r.sticky && !r.warning && r.decision === p.decision)) return false;
  const span = findQuote(clientText, p.quote);
  if (!span) return false;
  const inside = (o: Point) => {
    const s = findQuote(clientText, o.quote);
    return s && s.start < span.end && span.start < s.end ? s : null;
  };
  const vagueSpans = points
    .filter((o) => o !== p && o.label === 'Unclear' && findVagueMatches(o.quote).length > 0)
    .map((o) => findQuote(clientText, o.quote))
    .filter((s): s is NonNullable<typeof s> => !!s && span.start <= s.start && s.end <= span.end);
  const confirmedSpans = points.filter((o) => o.label === 'Confirmed' && o.decision === p.decision).map(inside).filter((s) => !!s);
  if (!vagueSpans.length || !confirmedSpans.length) return false;
  // every vague word in the quote must have its own Unclear point
  for (const m of findVagueMatches(clientText.slice(span.start, span.end))) {
    const start = span.start + m.start;
    const end = span.start + m.end;
    if (!vagueSpans.some((s) => s.start <= start && end <= s.end)) return false;
  }
  // every letter or digit of the quote is covered by a vague Unclear point or a same-decision Confirmed point
  for (let i = span.start; i < span.end; i++) {
    if (!/[\p{L}\p{N}]/u.test(clientText[i])) continue;
    if (![...vagueSpans, ...confirmedSpans].some((s) => s.start <= i && i < s.end)) return false;
  }
  return true;
}

/** Full analysis with the rule engine only. Nothing leaves the browser. */
export function analyzeRulesOnly(clientText: string): Analysis {
  const { points, ignored } = runRules(clientText);
  return buildAnalysis(clientText, mergePoints([], points), ignored, 'rules');
}

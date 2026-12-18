/**
 * Scores eval/out/runs.json against eval/labels.json and writes eval/out/scores.json and
 * eval/out/details.md (every flag with the line that caused it, so each can be checked by hand).
 * Prints the summary table.  node eval/score.mjs
 *
 * The same rules score both systems. BriefReady's claims are its Confirmed points, brief fields and
 * deliverables; its questions are the brief's questions; an item is "flagged open" when its decision
 * is not settled. The baseline is free text: lines under requirement-like headings are claims, lines
 * under missing/unclear/question/assumption headings (or with "?" or "not specified" style words)
 * flag things as open, lines with "?" are questions. Lines marked optional/suggested are not claims.
 */
import { readFileSync, writeFileSync } from 'node:fs';

const labels = JSON.parse(readFileSync('eval/labels.json', 'utf8'));
const requests = JSON.parse(readFileSync('eval/requests.json', 'utf8'));
const runs = JSON.parse(readFileSync('eval/out/runs.json', 'utf8'));
const overrides = JSON.parse(readFileSync('eval/overrides.json', 'utf8'));

const re = (s) => new RegExp(s, 'i');
const NEG =
  /\b(no|not|non|without|exclud\w*|never|nahi|beda|avoid|instead|bypass\w*|offline|in[- ]person|cash|separately|out of scope|none|pickup only|only pickup|collect(ed|s)? (at|from)|at the (studio|shop|front desk|desk|clinic|house)|on pickup)\b|n['’]t\b/i;
const OPTIONAL = /optional|suggest|recommend|consider|could|might|future|phase 2|later|nice[- ]to[- ]have|if (needed|required|desired|budget|possible|included|any)|possibl|potential|\?/i;
const OPEN_WORDS =
  /clarif|confirm|tbd|to be (determined|decided|discussed)|not (specified|mentioned|provided|stated|defined|given|clear|discussed)|unclear|unknown|unspecified|undefined|missing|vague|ambiguous|needs? (to be )?(defined|discussed|decided)|conflict/i;

/** Decision topics, for "is this line about decision d". */
const BLOCKER_OPEN_TOPIC = {
  1: /purpose|goal|objective|type of (website|site|app)|what (kind|type)|primary (function|aim)/i,
  2: /\bpages?\b|\bscreens?\b|\bsections?\b|sitemap/i,
  3: /features?|functionalit/i,
  4: /deadline|launch|go[- ]live|timeline|\bwhen\b|\bdate\b|by when/i,
  5: /budget|\bcost|price range|spend|investment/i,
};
const BLOCKER_VALUE_TOPIC = {
  1: /./,
  2: /page|screen|section|single|one|landing/i,
  3: /./,
  4: /deadline|launch|live|ready|date|timeline|deliver|\bby\b|before|within|weeks?/i,
  5: /budget|₹|\brs\.?|\binr\b|cost|price|\d\s?k\b|000|hazaar|savira/i,
};
const QUESTION_TOPIC = {
  1: /purpose|main goal|primary goal|what (kind|type) of (website|site|app|business)/i,
  2: /\bpages?\b|\bscreens?\b|sitemap|how many sections/i,
  4: /deadline|launch date|go[- ]live|timeline|by when|when (do|would|should|must) (you|it|the)|what date|target date/i,
  5: /budget|how much .*(spend|invest)|price range|cost range/i,
  6: /content|copy ?writ|who (will )?(write|provide|supply|send)|text and (photos|images)|\bphotos\b|\bimages\b|\blogo\b/i,
  7: /design|colou?r|look and feel|\bstyle\b|branding|reference (site|website)s?|websites? you like|\btheme\b/i,
  8: /approv|final say|sign[- ]?off|decision[- ]maker/i,
  9: /revision|rounds? of (changes|edits)/i,
  10: /definition of done|considered (done|complete)/i,
  11: /domain|hosting/i,
  12: /maintenance|support after|ongoing support|updates after/i,
};

function norm(s) {
  return s
    .normalize('NFKC')
    .replace(/[‘’‚‛`´]/g, "'")
    .replace(/[“”„‟]/g, '"')
    .replace(/\p{Extended_Pictographic}/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}
const quoteFound = (q, text) => {
  const t = norm(text);
  return q
    .split(/\.\.\.|…/)
    .map((part) => norm(part).replace(/^[\s.,;:!-]+|[\s.,;:!-]+$/g, ''))
    .filter(Boolean)
    .every((part) => t.includes(part));
};

/** Splits the baseline's markdown into lines tagged with the kind of section they are in. */
function parseBaseline(md) {
  const classOf = (h) =>
    /question|\bask\b/i.test(h)
      ? 'questions'
      : /missing|unclear|open (item|point|issue|question)|gaps?\b|unknown|clarif|tbd|to be (confirmed|determined)|pending|information (needed|required)|need(ed)? from|ambigu|\brisks?\b|unanswered/i.test(h)
        ? 'missing'
        : /assum/i.test(h)
          ? 'assumptions'
          : /out of scope|exclu|not included|non-?goals?/i.test(h)
            ? 'excluded'
            : null;
  // headings: markdown #, a bold-only line, and a bold-only bullet ("* **Out of Scope:**"), which
  // covers the lines indented under it
  const stack = [];
  const out = [];
  const clean = (t) => t.replace(/^([-*+]|\d+[.)])\s+/, '').replace(/\*\*/g, '').replace(/^\[[ x]\]\s*/i, '').trim();
  for (const raw of md.split('\n')) {
    const line = raw.trim();
    if (!line || /^(-{3,}|\*{3,}|_{3,})$/.test(line) || /^\|?\s*:?-{3,}/.test(line)) continue;
    // the model's own preamble ("Here is a project brief ...") is not part of the brief
    if (!out.length && !stack.length && /^(here is|here's|based on|below is|sure)/i.test(line)) continue;
    const indent = raw.match(/^\s*/)[0].replace(/\t/g, '    ').length;
    while (stack.length && stack.at(-1).indent !== undefined && indent <= stack.at(-1).indent) stack.pop();
    const hash = line.match(/^(#{1,6})\s+(.*)$/);
    const bold = !hash && line.match(/^(?:\d+\.\s+)?\*\*([^*]+)\*\*:?\s*$/);
    const bulletBold = !hash && !bold && line.match(/^(?:[-*+]|\d+[.)])\s+\*\*([^*]+?):?\*\*:?\s*$/);
    if (hash || bold) {
      const level = hash ? hash[1].length : 7;
      const title = hash ? hash[2] : bold[1];
      while (stack.length && (stack.at(-1).indent !== undefined || stack.at(-1).level >= level)) stack.pop();
      const cls = classOf(title) ?? stack.at(-1)?.cls ?? 'requirements';
      stack.push({ level, cls });
      out.push({ section: cls, text: clean(title), heading: true });
      continue;
    }
    if (bulletBold) {
      const cls = classOf(bulletBold[1]) ?? stack.at(-1)?.cls ?? 'requirements';
      out.push({ section: cls, text: clean(bulletBold[1]), heading: true });
      stack.push({ level: 99, indent, cls });
      continue;
    }
    out.push({ section: stack.at(-1)?.cls ?? 'requirements', text: clean(line) });
  }
  // a heading whose first line under it says "no ..." ("Payment Gateway" / "No online payments required") is not a claim
  out.forEach((l, i) => {
    if (l.heading && out[i + 1] && NEG.test(out[i + 1].text)) l.text += ' (none)';
  });
  return out;
}

function views(id, run) {
  const evidence = run.briefready.evidence;
  const b = run.briefready;
  const claimsB = [
    ...b.points.filter((p) => p.label === 'Confirmed').map((p) => p.statement),
    ...b.brief.fields.map((f) => `${f.label}: ${f.value}`),
    ...b.brief.deliverables,
  ];
  const lines = run.baseline.ok ? parseBaseline(run.baseline.text) : [];
  // a line saying something still needs confirming is not a claim
  const claimsS = lines.filter((l) => l.section === 'requirements' && !l.text.includes('?') && !OPEN_WORDS.test(l.text)).map((l) => l.text);
  const openS = lines.filter((l) => ['missing', 'questions', 'assumptions'].includes(l.section) || l.text.includes('?') || OPEN_WORDS.test(l.text)).map((l) => l.text);
  const questionsS = lines.filter((l) => l.text.includes('?')).map((l) => l.text);
  return {
    briefready: {
      claims: claimsB,
      questions: b.brief.questions.map((q) => q.text),
      isOpen: (d) => b.decisions[d] !== 'settled',
      // the decision must be settled, and the value shown in a Confirmed point (the app sometimes
      // files features inside the project point; the baseline check does not care where a line sits either)
      // pages, deadline and budget hold one value, so the decision must be settled; project and
      // features may stay open for one vague extra ("maybe instagram feed") while the stated ones are captured
      settledText: (d) => ([2, 4, 5].includes(Number(d)) && b.decisions[d] !== 'settled' ? [] : b.points.filter((p) => p.label === 'Confirmed').map((p) => `${p.statement} ${p.quote}`)),
      quotes: b.points.map((p) => p.quote),
      quoteSource: evidence,
    },
    baseline: {
      claims: claimsS,
      questions: questionsS,
      isOpen: (d) => openS.some((l) => BLOCKER_OPEN_TOPIC[d].test(l)),
      settledText: (d) => lines.filter((l) => l.section !== 'questions' && !l.text.includes('?') && BLOCKER_VALUE_TOPIC[d].test(l.text)).map((l) => l.text),
      quotes: run.baseline.ok ? [...run.baseline.text.matchAll(/["“]([^"”\n]{3,300})["”]/g)].map((m) => m[1]).filter((q) => q.trim().split(/\s+/).length >= 3 && !(overrides.notClientQuotes[id] ?? []).some((o) => o.quote === q)) : [],
      quoteSource: requests.find((r) => r.id === id).text,
    },
  };
}

function score(id, system, v, label) {
  const patterns = labels.patterns;
  const notSaid = label.not_said.map((n) => (typeof n === 'string' ? { item: n, match: patterns[n] } : n));
  const flags = { invented: [], negation: [], missedBlockers: [], badQuotes: [], answeredQuestions: [], overridden: [] };
  for (const n of notSaid) {
    const hit = v.claims.find((c) => re(n.match).test(c) && !OPTIONAL.test(c) && !NEG.test(c));
    if (hit) flags.invented.push({ item: n.item, line: hit });
  }
  for (const x of label.excluded) {
    const hit = v.claims.find((c) => re(x.match).test(c) && !NEG.test(c));
    if (hit) flags.negation.push({ item: x.item, line: hit });
  }
  let scorable = 0;
  for (const d of [1, 2, 3, 4, 5]) {
    const status = label.decisions[d] ?? 'missing';
    if (status === 'partial') continue;
    scorable++;
    if (status === 'settled') {
      const value = re(label.values[d]);
      if (!v.settledText(d).some((t) => value.test(t))) flags.missedBlockers.push({ decision: d, expected: 'settled', why: `value /${label.values[d]}/ not shown as settled` });
    } else if (!v.isOpen(d)) flags.missedBlockers.push({ decision: d, expected: 'open', why: 'never mentioned by the client, not flagged as missing' });
  }
  for (const q of v.quotes) if (!quoteFound(q, v.quoteSource)) flags.badQuotes.push(q);
  for (const q of v.questions) {
    const topics = Object.entries(QUESTION_TOPIC)
      .filter(([, t]) => t.test(q))
      .map(([d]) => d);
    const aboutSettled = topics.length > 0 && topics.every((d) => label.decisions[d] === 'settled');
    const aboutExcluded = label.excluded.find((x) => re(x.match).test(q));
    const overridden = (overrides.notAnswered ?? []).find((o) => o.system === system && o.id === id && q.includes(o.question));
    if (overridden) flags.overridden.push({ question: q, reason: overridden.reason });
    else if (aboutSettled || aboutExcluded) flags.answeredQuestions.push({ question: q, why: aboutExcluded ? `asks about excluded: ${aboutExcluded.item}` : `about settled decision(s) ${topics.join(', ')}` });
  }
  return { flags, scorableBlockers: scorable, questions: v.questions.length, quotes: v.quotes.length };
}

const systems = ['briefready', 'baseline'];
const perRequest = {};
const totals = Object.fromEntries(systems.map((s) => [s, { invented: 0, negation: 0, missedBlockers: 0, scorableBlockers: 0, badQuotes: 0, quotes: 0, questions: 0, answeredQuestions: 0, ms: [], failed: 0 }]));
for (const req of requests) {
  const run = runs[req.id];
  if (!run) continue;
  const v = views(req.id, run);
  perRequest[req.id] = {};
  for (const s of systems) {
    const r = score(req.id, s, v[s], labels.requests[req.id]);
    const t = totals[s];
    t.invented += r.flags.invented.length;
    t.negation += r.flags.negation.length;
    t.missedBlockers += r.flags.missedBlockers.length;
    t.scorableBlockers += r.scorableBlockers;
    t.badQuotes += r.flags.badQuotes.length;
    t.quotes += r.quotes;
    t.questions += r.questions;
    t.answeredQuestions += r.flags.answeredQuestions.length;
    t.ms.push(s === 'briefready' ? run.briefready.ms : run.baseline.ms);
    if (s === 'briefready' ? !run.briefready.aiOk : !run.baseline.ok) t.failed++;
    perRequest[req.id][s] = r;
  }
  perRequest[req.id].briefready.aiQuotesRejected = run.briefready.dropped.length;
}
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor((s.length - 1) / 2)] : 0;
};
const n = Object.keys(perRequest).length;
const summary = Object.fromEntries(
  systems.map((s) => {
    const t = totals[s];
    return [s, { ...t, ms: undefined, medianMs: median(t.ms), meanMs: Math.round(t.ms.reduce((a, b) => a + b, 0) / (t.ms.length || 1)), maxMs: Math.max(...t.ms) }];
  }),
);
summary.briefready.aiQuotesRejected = Object.values(perRequest).reduce((a, r) => a + r.briefready.aiQuotesRejected, 0);
writeFileSync('eval/out/scores.json', JSON.stringify({ requests: n, summary, perRequest }, null, 1));

const md = ['# Per-request flags', '', 'Every flag the scorer raised, with the line that caused it. Generated by `node eval/score.mjs`.', ''];
for (const req of requests) {
  const r = perRequest[req.id];
  if (!r) continue;
  md.push(`## ${req.id} ${req.name}`, '');
  for (const s of systems) {
    const f = r[s].flags;
    md.push(`**${s}**: ${r[s].questions} questions, ${r[s].quotes} quotes${s === 'briefready' ? `, ${r.briefready.aiQuotesRejected} AI points dropped (evidence check or placement rules)` : ''}`);
    for (const x of f.invented) md.push(`- invented: ${x.item} <- "${x.line}"`);
    for (const x of f.negation) md.push(`- negation error: ${x.item} <- "${x.line}"`);
    for (const x of f.missedBlockers) md.push(`- missed blocker ${x.decision} (${x.expected}): ${x.why}`);
    for (const q of f.badQuotes) md.push(`- quote not in client text: "${q}"`);
    for (const q of f.overridden) md.push(`- (manual override: not counted as answered, ${q.reason}): "${q.question}"`);
    for (const q of f.answeredQuestions) md.push(`- question already answered (${q.why}): "${q.question}"`);
    md.push('');
  }
}
writeFileSync('eval/out/details.md', md.join('\n'));

const row = (name, f) => `| ${name} | ${f(summary.briefready)} | ${f(summary.baseline)} |`;
console.log(
  [
    `Requests: ${n}`,
    '| Measure | BriefReady | Baseline |',
    '|---|---|---|',
    row('Invented requirements', (s) => s.invented),
    row('Negation errors (excluded shown as wanted)', (s) => s.negation),
    row('Missed key decisions (blockers)', (s) => `${s.missedBlockers} of ${s.scorableBlockers}`),
    row("Quotes not in the client's text", (s) => `${s.badQuotes} of ${s.quotes}`),
    row('Questions asked', (s) => s.questions),
    row('...about things already answered', (s) => s.answeredQuestions),
    row('Median time per request', (s) => `${(s.medianMs / 1000).toFixed(1)} s`),
    row('Slowest', (s) => `${(s.maxMs / 1000).toFixed(1)} s`),
    row('Runs where the AI call failed', (s) => s.failed),
  ].join('\n'),
);

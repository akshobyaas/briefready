/**
 * Runs BriefReady's pipeline (with AI) and the single-prompt baseline once on every request in
 * eval/requests.json and saves the raw outputs to eval/out/runs.json. Needs GEMINI_API_KEY in .env.
 *
 *   node eval/run.mjs            runs whatever is not in eval/out/runs.json yet
 *   node eval/run.mjs --fresh    runs everything again
 *
 * BriefReady goes the way the app goes: a WhatsApp thread is cut to the guessed client's lines, the
 * AI is called through the same server code as /api/analyze, then the evidence check, the rules and
 * the brief run as in the browser. If the AI call fails the app falls back to rules only; that is
 * recorded (aiOk: false). Time is the wall clock of the call(s) that produced the answer plus the
 * local pipeline; waits after a rate limit (429) are not counted, and are listed.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, loadEnv } from 'vite';

const OUT = 'eval/out/runs.json';
const fresh = process.argv.includes('--fresh');
const env = { ...loadEnv('development', process.cwd(), 'GEMINI_'), ...process.env };
if (!env.GEMINI_API_KEY) {
  console.error('GEMINI_API_KEY is missing (put it in .env).');
  process.exit(1);
}
const requests = JSON.parse(readFileSync('eval/requests.json', 'utf8'));
mkdirSync('eval/out', { recursive: true });
const runs = !fresh && existsSync(OUT) ? JSON.parse(readFileSync(OUT, 'utf8')) : {};
const save = () => writeFileSync(OUT, JSON.stringify(runs, null, 1));
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

const vite = await createServer({ server: { middlewareMode: true, ws: false, watch: null }, appType: 'custom', logLevel: 'error' });
const load = (f) => vite.ssrLoadModule(f);
const { analyzeRulesOnly, analyzeWithAi } = await load('/src/lib/analyze.ts');
const { combine, toMessage } = await load('/src/lib/project.ts');
const { buildBrief } = await load('/src/lib/brief.ts');
const { analyzeWithGemini, DEFAULT_MODEL } = await load('/src/lib/gemini.ts');
const { toPoints } = await load('/src/lib/aiContract.ts');
const { clientLines, guessClient, looksLikeThread, parseThread } = await load('/src/lib/threadCleanup.ts');
const { runBaseline, BASELINE_PROMPT } = await load('/eval/baseline.ts');

async function briefReady(text) {
  const thread = looksLikeThread(text) ? parseThread(text) : null;
  const client = thread ? guessClient(thread) : null;
  const evidence = thread && client ? clientLines(thread, client) : text.trim();
  const waits = [];
  let attempts = [];
  let t0 = Date.now();
  const call = () => {
    attempts = [];
    t0 = Date.now();
    return analyzeWithGemini(evidence, { apiKey: env.GEMINI_API_KEY, model: env.GEMINI_MODEL, fallbackModel: env.GEMINI_FALLBACK_MODEL, onAttempt: (a) => attempts.push(a) });
  };
  let ai = await call();
  for (let i = 0; i < 2 && !ai.ok && ai.rateLimited; i++) {
    waits.push(60_000);
    await sleep(60_000);
    ai = await call();
  }
  const aiPoints = ai.ok ? toPoints(ai.points) : null;
  const out = aiPoints ? analyzeWithAi(evidence, aiPoints) : { analysis: analyzeRulesOnly(evidence), dropped: [] };
  const view = combine([toMessage(0, evidence, out.analysis)]);
  const brief = buildBrief(view.analysis);
  const ms = Date.now() - t0;
  const a = view.analysis;
  return {
    ms,
    aiOk: ai.ok,
    aiError: ai.ok ? undefined : ai.error,
    model: ai.ok ? ai.model : null,
    attempts,
    waits,
    client,
    evidence,
    rawAiPoints: ai.ok ? ai.points : [],
    dropped: out.dropped.map((p) => ({ label: p.label, decision: p.decision, statement: p.statement, quote: p.quote })),
    points: a.points.map((p) => ({ label: p.label, decision: p.decision, statement: p.statement, quote: p.quote, source: p.source, question: p.question })),
    decisions: Object.fromEntries(a.decisions.map((d) => [d.item.id, d.status])),
    ready: a.ready,
    brief: {
      title: brief.title,
      fields: brief.fields.filter((f) => f.value).map((f) => ({ label: f.label, decision: f.decision, value: f.value })),
      deliverables: brief.deliverables.map((d) => d.text),
      notIncluded: brief.notIncluded.map((d) => d.text),
      questions: brief.questions.map((q) => ({ text: q.text, decision: q.decision })),
    },
  };
}

async function baseline(text) {
  const waits = [];
  let r = await runBaseline(text, { apiKey: env.GEMINI_API_KEY, model: env.GEMINI_MODEL || DEFAULT_MODEL });
  for (let i = 0; i < 3 && !r.ok && (r.status === 429 || (r.status ?? 0) >= 500 || r.error === 'TimeoutError'); i++) {
    const wait = r.status === 429 ? 60_000 : 5_000;
    waits.push({ wait, after: r.error });
    await sleep(wait);
    r = await runBaseline(text, { apiKey: env.GEMINI_API_KEY, model: env.GEMINI_MODEL || DEFAULT_MODEL });
  }
  return { ...r, waits };
}

for (const req of requests) {
  const done = runs[req.id];
  if (done?.briefready?.aiOk && done?.baseline?.ok) continue;
  const entry = { ...(done ?? {}), when: new Date().toISOString() };
  if (!done?.briefready?.aiOk) entry.briefready = await briefReady(req.text);
  await sleep(4_000);
  if (!done?.baseline?.ok) entry.baseline = await baseline(req.text);
  runs[req.id] = entry;
  save();
  const b = entry.briefready;
  const s = entry.baseline;
  console.log(
    `${req.id} BriefReady ${b.aiOk ? `AI ok (${b.model})` : `AI FAILED: ${b.aiError}`} ${b.ms}ms, ${b.brief.questions.length} q | baseline ${s.ok ? 'ok' : `FAILED: ${s.error}`} ${s.ms}ms ${s.text.length} chars`,
  );
  await sleep(4_000);
}
runs._meta = { baselinePrompt: BASELINE_PROMPT, defaultModel: DEFAULT_MODEL, envModel: env.GEMINI_MODEL || null };
save();
await vite.close();
process.exit(0);

/**
 * Runs the request + reply pairs (src/lib/pairs.ts) through the real pipeline and prints the review.
 *
 *   npm run pairs                  rules only
 *   npm run pairs -- ai            with the real AI (needs GEMINI_API_KEY in .env)
 *   npm run pairs -- ai cafe ngo   only these pairs
 *   PAIRS_CACHE=file.json          keep the AI's answers in a file and reuse them
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, loadEnv } from 'vite';

const args = process.argv.slice(2);
const useAi = args.includes('ai');
const names = args.filter((a) => a !== 'ai');
const env = { ...loadEnv('development', process.cwd(), 'GEMINI_'), ...process.env };
const cacheFile = process.env.PAIRS_CACHE;
const cache = cacheFile && existsSync(cacheFile) ? JSON.parse(readFileSync(cacheFile, 'utf8')) : {};

const vite = await createServer({ server: { middlewareMode: true, ws: false, watch: null }, appType: 'custom', logLevel: 'error' });
const load = (f) => vite.ssrLoadModule(`/src/lib/${f}.ts`);
const { analyzeRulesOnly, analyzeWithAi } = await load('analyze');
const { analyzeReply } = await load('reply');
const { combine, toMessage } = await load('project');
const { buildBrief, snapshotQuestions } = await load('brief');
const { analyzeWithGemini } = await load('gemini');
const { toPoints } = await load('aiContract');
const { CAFE, PAIRS, FRESH } = await load('pairs');

async function ask(key, text, context) {
  if (!useAi) return null;
  if (!cache[key]) {
    const call = () => analyzeWithGemini(text, { apiKey: env.GEMINI_API_KEY, model: env.GEMINI_MODEL, fallbackModel: env.GEMINI_FALLBACK_MODEL, context });
    let r = await call();
    if (!r.ok && r.rateLimited) {
      // the free quota is per minute: wait once, then try again
      await new Promise((done) => setTimeout(done, 45_000));
      r = await call();
    }
    if (!r.ok) {
      console.log(`  !! AI failed for ${key}: ${r.error}`);
      return null;
    }
    cache[key] = r.points;
    if (cacheFile) writeFileSync(cacheFile, JSON.stringify(cache, null, 1));
  }
  return toPoints(cache[key]);
}

function show(title, messages) {
  const view = combine(messages);
  const brief = buildBrief(view.analysis);
  console.log(`--- ${title} (ready: ${view.analysis.ready})`);
  for (const p of view.analysis.points) console.log(`  ${p.label.padEnd(9)} d${String(p.decision).padEnd(5)} ${p.source.padEnd(4)} m${p.msg ?? 0} "${p.quote}" => ${p.statement}`);
  for (const c of view.openConflicts) console.log(`  CHANGED   d${c.decision} "${c.old.quote}" -> "${c.new.quote}"${c.applied ? ' (applied)' : ''}`);
  console.log(`  title: ${brief.title}`);
  for (const f of brief.fields) if (f.value) console.log(`  | ${f.label}: ${f.value}`);
  console.log(`  | open: ${view.analysis.decisions.filter((d) => d.status !== 'settled').map((d) => `${d.item.short}=${d.status}`).join(', ')}`);
  for (const q of brief.questions) console.log(`  ? ${q.text}`);
  return brief;
}

for (const pair of [CAFE, ...PAIRS, ...FRESH].filter((p) => !names.length || names.includes(p.name))) {
  console.log(`\n===== ${pair.name}\n> ${pair.request}`);
  const a1 = await ask(`${pair.name}/request`, pair.request);
  const m0 = toMessage(0, pair.request, a1 ? analyzeWithAi(pair.request, a1).analysis : analyzeRulesOnly(pair.request));
  const sent = snapshotQuestions(show('request', [m0]));
  console.log(`> ${pair.reply}`);
  const a2 = await ask(`${pair.name}/reply`, pair.reply, sent.map((q) => q.text));
  const ra = analyzeReply(pair.reply, sent, a2);
  show('after reply', [m0, toMessage(1, pair.reply, ra.analysis, { sent, numbered: ra.numbered })]);
}
await vite.close();
process.exit(0);

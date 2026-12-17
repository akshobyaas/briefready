/**
 * Measures the real AI review: the yoga-studio request and examples 1-5, 3 times each, one after
 * another, through the same server code as /api/analyze. Needs GEMINI_API_KEY in .env.
 *
 *   npm run ai:timing            (or: npm run ai:timing -- 1   for one round)
 *
 * Prints timings and outcomes only, never the request text or the key.
 */
import { createServer, loadEnv } from 'vite';

const rounds = Number(process.argv[2] ?? 3);
const env = { ...loadEnv('development', process.cwd(), 'GEMINI_'), ...process.env };
if (!env.GEMINI_API_KEY) {
  console.error('GEMINI_API_KEY is missing (put it in .env).');
  process.exit(1);
}

const vite = await createServer({ server: { middlewareMode: true, ws: false, watch: null }, appType: 'custom', logLevel: 'error' });
const { analyzeWithGemini } = await vite.ssrLoadModule('/src/lib/gemini.ts');
const { EXAMPLES } = await vite.ssrLoadModule('/src/lib/examples.ts');
const { NEW_REQUESTS } = await vite.ssrLoadModule('/src/lib/newRequests.ts');
const requests = [['yoga studio', NEW_REQUESTS.yogaStudio], ...EXAMPLES.slice(0, 5).map((e) => [`example ${e.id}`, e.text])];

const runs = [];
const calls = [];
for (let round = 1; round <= rounds; round++) {
  for (const [name, text] of requests) {
    const attempts = [];
    const t0 = Date.now();
    const r = await analyzeWithGemini(text, {
      apiKey: env.GEMINI_API_KEY,
      model: env.GEMINI_MODEL,
      fallbackModel: env.GEMINI_FALLBACK_MODEL,
      onAttempt: (a) => attempts.push(a),
    });
    const ms = Date.now() - t0;
    runs.push({ name, ok: r.ok, ms });
    calls.push(...attempts);
    const detail = attempts
      .map((a) => `${a.model} ${a.ms}ms ${a.outcome}${a.status ? ` ${a.status}` : ''} in=${a.promptTokens ?? '-'} out=${a.outputTokens ?? '-'} think=${a.thoughtTokens ?? 0}`)
      .join(' -> ');
    console.log(`#${round} ${name.padEnd(12)} ${r.ok ? `AI ok (${r.points.length} points)` : 'FELL BACK'} ${ms}ms | ${detail}`);
  }
}
await vite.close();

const ok = runs.filter((r) => r.ok);
const times = ok.map((r) => r.ms).sort((a, b) => a - b);
console.log(`\nAI result: ${ok.length}/${runs.length} (${Math.round((100 * ok.length) / runs.length)}%)`);
if (times.length) console.log(`Time to AI result: median ${times[Math.floor(times.length / 2)]}ms, slowest ${times.at(-1)}ms`);
for (const [name] of requests) {
  const mine = runs.filter((r) => r.name === name);
  console.log(`  ${name.padEnd(12)} ${mine.filter((r) => r.ok).length}/${mine.length}  ${mine.map((r) => `${r.ms}ms`).join(', ')}`);
}
const tally = {};
for (const c of calls) tally[`${c.model} ${c.outcome}${c.status && c.outcome !== 'ok' ? ` ${c.status}` : ''}`] = (tally[`${c.model} ${c.outcome}${c.status && c.outcome !== 'ok' ? ` ${c.status}` : ''}`] ?? 0) + 1;
console.log('Gemini calls:', tally);
process.exit(0);

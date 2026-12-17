/**
 * POST /api/analyze  { text: string }  ->  { points, model }  or  { error }
 *
 * Vercel serverless function (Node). Reads the Gemini key from GEMINI_API_KEY only; the key never
 * reaches the browser. Phone numbers and emails are masked before the text leaves this server.
 * Any failure returns an error so the app falls back to the built-in rules with a notice.
 */

import { MAX_CONTEXT } from '../src/lib/aiContract.js';
import { analyzeWithGemini } from '../src/lib/gemini.js';

const MIN_CHARS = 10;
const MAX_CHARS = 5000;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

export async function POST(request: Request): Promise<Response> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return json({ error: 'AI review is not set up on this server (GEMINI_API_KEY is missing).' }, 503);

  let text: unknown;
  let context: unknown;
  try {
    const body = (await request.json()) as { text?: unknown; context?: unknown };
    text = body?.text;
    context = body?.context;
  } catch {
    return json({ error: 'Send JSON like {"text": "..."}.' }, 400);
  }
  if (typeof text !== 'string' || text.trim().length < MIN_CHARS) {
    return json({ error: `The request must be at least ${MIN_CHARS} characters.` }, 400);
  }
  if (text.length > MAX_CHARS) return json({ error: `The request must be at most ${MAX_CHARS} characters.` }, 400);

  // a client reply comes with the questions it answers: up to 10 short strings, used as context only
  const questions =
    Array.isArray(context) && context.length <= MAX_CONTEXT && context.every((q) => typeof q === 'string' && q.length <= 500)
      ? (context as string[])
      : [];

  const result = await analyzeWithGemini(text, {
    apiKey,
    context: questions,
    model: process.env.GEMINI_MODEL,
    fallbackModel: process.env.GEMINI_FALLBACK_MODEL,
  });
  if (!result.ok) {
    // log the reason only, never the client's text
    console.error(`[analyze] AI review failed: ${result.error}`);
    return json({ error: `AI review failed: ${result.error}.` }, 502);
  }
  return json({ points: result.points, model: result.model });
}

/**
 * Server-side AI review: mask contact details, ask Gemini for points as structured JSON, validate
 * with Zod, retry once, and put the masked details back. The fetch function is passed in so the
 * logic can be tested without the network. Used by api/analyze.ts.
 */

import { GEMINI_RESPONSE_SCHEMA, SYSTEM_PROMPT, buildUserPrompt, parseAiOutput, type AiPoint } from './aiContract.js';
import { maskContacts, unmask } from './mask.js';

/**
 * Flash-Lite answers in about 2 s; 3.8 Flash took 15-60 s on the live site (often overloaded), so
 * Flash-Lite goes first and 3.8 Flash is the retry. Override with GEMINI_MODEL / GEMINI_FALLBACK_MODEL.
 */
export const DEFAULT_MODEL = 'gemini-3.5-flash-lite';
/** Used for the retry when the main model is overloaded (HTTP 503 / 429) or too slow. */
export const DEFAULT_FALLBACK_MODEL = 'gemini-3.8-flash';
/**
 * Both attempts together get at most this long, so the browser (which gives up at 12 s) gets an
 * answer or an error in time. The main model gets up to MAIN_TIMEOUT_MS of it; the retry gets
 * whatever is left.
 */
export const TOTAL_TIMEOUT_MS = 11_000;
export const MAIN_TIMEOUT_MS = 7_000;
/** No retry when less than this is left: it could not finish in time. */
const MIN_RETRY_MS = 1_500;

/**
 * Quoting and sorting needs little reasoning, and the default thinking made replies take up to a
 * minute. Flash-Lite accepts "minimal"; 3.x Flash rejects it, so it gets "low".
 */
export function thinkingLevelFor(model: string): string {
  return /lite/i.test(model) ? 'minimal' : 'low';
}
const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models';

export interface GeminiOptions {
  apiKey: string;
  model?: string;
  /** Model for the retry when the main model is overloaded. */
  fallbackModel?: string;
  fetchImpl?: typeof fetch;
  /** Override the thinking level for every attempt. */
  thinkingLevel?: string;
  /** Override the main model's timeout in ms. */
  timeoutMs?: number;
  /** Override the total time for both attempts in ms. */
  totalMs?: number;
  /** For a client reply: the questions the client was sent, in order (context only). */
  context?: string[];
}

export type GeminiResult = { ok: true; points: AiPoint[]; model: string } | { ok: false; error: string };

class AttemptError extends Error {
  constructor(
    message: string,
    readonly retry: boolean,
    readonly overloaded = false,
  ) {
    super(message);
  }
}

interface GeminiResponse {
  candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] }; finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
}

async function attempt(text: string, model: string, timeoutMs: number, opts: GeminiOptions): Promise<AiPoint[]> {
  const doFetch = opts.fetchImpl ?? fetch;
  let res: Response;
  try {
    res = await doFetch(`${ENDPOINT}/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': opts.apiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
        contents: [{ role: 'user', parts: [{ text: buildUserPrompt(text, opts.context) }] }],
        generationConfig: {
          responseMimeType: 'application/json',
          responseJsonSchema: GEMINI_RESPONSE_SCHEMA,
          thinkingConfig: { thinkingLevel: opts.thinkingLevel || thinkingLevelFor(model) },
        },
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    const timedOut = e instanceof Error && e.name === 'TimeoutError';
    throw new AttemptError(timedOut ? `${model} took too long` : `request failed (${e instanceof Error ? e.name : 'error'})`, true, timedOut);
  }
  if (!res.ok) {
    // 429 and 5xx may pass on a second try; bad key or bad request will not
    let detail = '';
    try {
      const err = ((await res.json()) as { error?: { status?: string } }).error;
      if (err?.status) detail = ` ${err.status}`;
    } catch {
      // no JSON body
    }
    throw new AttemptError(`Gemini returned HTTP ${res.status}${detail}`, res.status === 429 || res.status >= 500, res.status === 429 || res.status === 503);
  }
  let body: GeminiResponse;
  try {
    body = (await res.json()) as GeminiResponse;
  } catch {
    throw new AttemptError('response was not JSON', true);
  }
  if (body.promptFeedback?.blockReason) throw new AttemptError(`blocked (${body.promptFeedback.blockReason})`, false);
  const raw = (body.candidates?.[0]?.content?.parts ?? [])
    .filter((p) => !p.thought && typeof p.text === 'string')
    .map((p) => p.text)
    .join('');
  const points = parseAiOutput(raw);
  if (!points) throw new AttemptError('output did not match the expected format', true);
  return points;
}

/**
 * Analyse client text with Gemini. Tries at most twice, within TOTAL_TIMEOUT_MS for both; when the
 * main model is overloaded or too slow the retry uses the fallback model. Never throws.
 */
export async function analyzeWithGemini(clientText: string, opts: GeminiOptions): Promise<GeminiResult> {
  let model = opts.model || DEFAULT_MODEL;
  const totalMs = opts.totalMs ?? TOTAL_TIMEOUT_MS;
  const deadline = Date.now() + totalMs;
  const { text, map } = maskContacts(clientText);
  let lastError = 'unknown error';
  for (let i = 0; i < 2; i++) {
    const left = deadline - Date.now();
    if (i > 0 && left < Math.min(MIN_RETRY_MS, totalMs / 4)) {
      lastError += '; no time left to retry';
      break;
    }
    const timeoutMs = i === 0 ? Math.min(opts.timeoutMs ?? MAIN_TIMEOUT_MS, left) : left;
    try {
      const points = await attempt(text, model, timeoutMs, opts);
      const restored = points.map((p) => ({
        ...p,
        statement: unmask(p.statement, map),
        quote: unmask(p.quote, map),
        reason: p.reason && unmask(p.reason, map),
        question: p.question && unmask(p.question, map),
      }));
      return { ok: true, points: restored, model };
    } catch (e) {
      lastError = e instanceof Error ? e.message : String(e);
      if (!(e instanceof AttemptError) || !e.retry) break;
      if (e.overloaded) model = opts.fallbackModel || DEFAULT_FALLBACK_MODEL;
    }
  }
  return { ok: false, error: lastError };
}

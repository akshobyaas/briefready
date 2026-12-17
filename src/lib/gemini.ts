/**
 * Server-side AI review: mask contact details, ask Gemini for points as structured JSON, validate
 * with Zod, retry once, and put the masked details back. The fetch function is passed in so the
 * logic can be tested without the network. Used by api/analyze.ts.
 */

import { GEMINI_RESPONSE_SCHEMA, SYSTEM_PROMPT, buildUserPrompt, parseAiOutput, type AiPoint } from './aiContract.js';
import { maskContacts, unmask } from './mask.js';

/**
 * Measured on 17 Dec 2026 (npm run ai:timing): 3.5 Flash-Lite answers in 1-7 s but is often
 * overloaded (HTTP 503 within about 1 s). 3.1 Flash-Lite answered 12 of 12 calls in 1-5 s; 3.8 Flash
 * only 5 of 12 (slow, small quota). Override with GEMINI_MODEL / GEMINI_FALLBACK_MODEL.
 */
export const DEFAULT_MODEL = 'gemini-3.5-flash-lite';
/** Tried once when the main model has a server error (5xx) or is too slow. */
export const DEFAULT_FALLBACK_MODEL = 'gemini-3.1-flash-lite';
/**
 * Both attempts together get at most this long, so the browser (which gives up at 25 s) gets an
 * answer or an error in time. The main model gets up to MAIN_TIMEOUT_MS of it; the retry gets
 * whatever is left.
 */
export const TOTAL_TIMEOUT_MS = 23_500;
export const MAIN_TIMEOUT_MS = 11_000;
/** Real reviews use 100-650 tokens; this leaves room for a 5,000-character request and stops runaways. */
export const MAX_OUTPUT_TOKENS = 4096;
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
  /** Called after every Gemini call with its timing and outcome. Never receives any client text. */
  onAttempt?: (log: AttemptLog) => void;
}

/** Why one Gemini call ended. */
export type AttemptOutcome = 'ok' | 'timeout' | 'rate_limited' | 'server_error' | 'http_error' | 'network' | 'bad_json' | 'blocked';

/** One Gemini call, for the server log: numbers and fixed words only, never client text. */
export interface AttemptLog {
  attempt: number;
  model: string;
  ms: number;
  outcome: AttemptOutcome;
  /** HTTP status, when Gemini answered. */
  status?: number;
  finishReason?: string;
  promptTokens?: number;
  outputTokens?: number;
  thoughtTokens?: number;
}

export type GeminiResult = { ok: true; points: AiPoint[]; model: string } | { ok: false; error: string; rateLimited?: boolean };

class AttemptError extends Error {
  constructor(
    message: string,
    readonly retry: boolean,
    /** Use the fallback model for the retry. */
    readonly switchModel: boolean,
    readonly outcome: AttemptOutcome,
  ) {
    super(message);
  }
}

interface GeminiResponse {
  candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] }; finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number };
}

const isTimeout = (e: unknown) => e instanceof Error && e.name === 'TimeoutError';

async function attempt(text: string, model: string, timeoutMs: number, opts: GeminiOptions, log: Partial<AttemptLog>): Promise<AiPoint[]> {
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
          maxOutputTokens: MAX_OUTPUT_TOKENS,
          thinkingConfig: { thinkingLevel: opts.thinkingLevel || thinkingLevelFor(model) },
        },
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    const timedOut = isTimeout(e);
    throw new AttemptError(timedOut ? `${model} took too long` : `request failed (${e instanceof Error ? e.name : 'error'})`, true, timedOut, timedOut ? 'timeout' : 'network');
  }
  log.status = res.status;
  if (!res.ok) {
    // a 5xx may pass on the fallback model; a bad key or bad request will not, and a 429 must not be hammered
    let detail = '';
    try {
      const err = ((await res.json()) as { error?: { status?: string } }).error;
      if (err?.status) detail = ` ${err.status}`;
    } catch {
      // no JSON body
    }
    throw new AttemptError(`Gemini returned HTTP ${res.status}${detail}`, res.status >= 500, res.status >= 500, res.status === 429 ? 'rate_limited' : res.status >= 500 ? 'server_error' : 'http_error');
  }
  let body: GeminiResponse;
  try {
    body = (await res.json()) as GeminiResponse;
  } catch (e) {
    if (isTimeout(e)) throw new AttemptError(`${model} took too long`, true, true, 'timeout');
    throw new AttemptError('response was not JSON', true, false, 'bad_json');
  }
  log.finishReason = body.candidates?.[0]?.finishReason;
  log.promptTokens = body.usageMetadata?.promptTokenCount;
  log.outputTokens = body.usageMetadata?.candidatesTokenCount;
  log.thoughtTokens = body.usageMetadata?.thoughtsTokenCount;
  if (body.promptFeedback?.blockReason) throw new AttemptError(`blocked (${body.promptFeedback.blockReason})`, false, false, 'blocked');
  const raw = (body.candidates?.[0]?.content?.parts ?? [])
    .filter((p) => !p.thought && typeof p.text === 'string')
    .map((p) => p.text)
    .join('');
  const points = parseAiOutput(raw);
  if (!points) throw new AttemptError('output did not match the expected format', true, false, 'bad_json');
  return points;
}

/**
 * Analyse client text with Gemini. Tries at most twice, within TOTAL_TIMEOUT_MS for both: after a
 * timeout or 5xx the retry uses the fallback model, after invalid output or a network error the same
 * model. A 429 is never retried. Never throws.
 */
export async function analyzeWithGemini(clientText: string, opts: GeminiOptions): Promise<GeminiResult> {
  let model = opts.model || DEFAULT_MODEL;
  const totalMs = opts.totalMs ?? TOTAL_TIMEOUT_MS;
  const deadline = Date.now() + totalMs;
  const { text, map } = maskContacts(clientText);
  // the questions may quote the client's number too; without its index it cannot be mixed up with the reply's own
  const context = opts.context?.map((q) => maskContacts(q).text.replace(/\[(phone|email) \d+\]/g, '[$1]'));
  let lastError = 'unknown error';
  for (let i = 0; i < 2; i++) {
    const left = deadline - Date.now();
    if (i > 0 && left < Math.min(MIN_RETRY_MS, totalMs / 4)) {
      lastError += '; no time left to retry';
      break;
    }
    const timeoutMs = i === 0 ? Math.min(opts.timeoutMs ?? MAIN_TIMEOUT_MS, left) : left;
    const started = Date.now();
    const log: Partial<AttemptLog> = {};
    const used = model;
    const report = (outcome: AttemptOutcome) => opts.onAttempt?.({ attempt: i + 1, model: used, ms: Date.now() - started, outcome, ...log });
    try {
      const points = await attempt(text, model, timeoutMs, { ...opts, context }, log);
      report('ok');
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
      report(e instanceof AttemptError ? e.outcome : 'network');
      if (e instanceof AttemptError && e.outcome === 'rate_limited') return { ok: false, error: lastError, rateLimited: true };
      if (!(e instanceof AttemptError) || !e.retry) break;
      if (e.switchModel) model = opts.fallbackModel || DEFAULT_FALLBACK_MODEL;
    }
  }
  return { ok: false, error: lastError };
}

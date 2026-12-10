/**
 * Server-side AI review: mask contact details, ask Gemini for points as structured JSON, validate
 * with Zod, retry once, and put the masked details back. The fetch function is passed in so the
 * logic can be tested without the network. Used by api/analyze.ts.
 */

import { GEMINI_RESPONSE_SCHEMA, SYSTEM_PROMPT, buildUserPrompt, parseAiOutput, type AiPoint } from './aiContract.js';
import { maskContacts, unmask } from './mask.js';

export const DEFAULT_MODEL = 'gemini-3.8-flash';
/** Used for the retry when the main model is overloaded (HTTP 503 / 429). */
export const DEFAULT_FALLBACK_MODEL = 'gemini-3.5-flash-lite';
const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models';

export interface GeminiOptions {
  apiKey: string;
  model?: string;
  /** Model for the retry when the main model is overloaded. */
  fallbackModel?: string;
  fetchImpl?: typeof fetch;
  /** Per-attempt timeout in ms. */
  timeoutMs?: number;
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

async function attempt(text: string, model: string, opts: GeminiOptions): Promise<AiPoint[]> {
  const doFetch = opts.fetchImpl ?? fetch;
  let res: Response;
  try {
    res = await doFetch(`${ENDPOINT}/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': opts.apiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
        contents: [{ role: 'user', parts: [{ text: buildUserPrompt(text) }] }],
        generationConfig: {
          responseMimeType: 'application/json',
          responseJsonSchema: GEMINI_RESPONSE_SCHEMA,
        },
      }),
      signal: AbortSignal.timeout(opts.timeoutMs ?? 30_000),
    });
  } catch (e) {
    throw new AttemptError(`request failed (${e instanceof Error ? e.name : 'error'})`, true);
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
 * Analyse client text with Gemini. Tries at most twice; when the main model is overloaded the
 * retry uses the fallback model. Never throws.
 */
export async function analyzeWithGemini(clientText: string, opts: GeminiOptions): Promise<GeminiResult> {
  let model = opts.model || DEFAULT_MODEL;
  const { text, map } = maskContacts(clientText);
  let lastError = 'unknown error';
  for (let i = 0; i < 2; i++) {
    try {
      const points = await attempt(text, model, opts);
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

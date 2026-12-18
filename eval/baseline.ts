/**
 * Single-prompt baseline for the Round 3 comparison: the same Gemini model the app uses, one plain
 * prompt, the client text pasted after it. No system prompt, no JSON schema, no rules, no evidence
 * check, no masking. Not used by the app.
 */
import { DEFAULT_MODEL, thinkingLevelFor } from '../src/lib/gemini';

export const BASELINE_PROMPT = 'Turn this client request into a project brief with requirements, missing information and questions';

export interface BaselineResult {
  ok: boolean;
  text: string;
  model: string;
  ms: number;
  status?: number;
  error?: string;
}

const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models';

/** One call. The thinking level matches the app's (minimal for Flash-Lite) so only the prompt differs. */
export async function runBaseline(clientText: string, opts: { apiKey: string; model?: string; fetchImpl?: typeof fetch }): Promise<BaselineResult> {
  const model = opts.model || DEFAULT_MODEL;
  const doFetch = opts.fetchImpl ?? fetch;
  const started = Date.now();
  try {
    const res = await doFetch(`${ENDPOINT}/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': opts.apiKey },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: `${BASELINE_PROMPT}:\n\n${clientText}` }] }],
        generationConfig: { maxOutputTokens: 8192, thinkingConfig: { thinkingLevel: thinkingLevelFor(model) } },
      }),
      signal: AbortSignal.timeout(90_000),
    });
    const body = (await res.json()) as { candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[]; error?: { status?: string } };
    const ms = Date.now() - started;
    if (!res.ok) return { ok: false, text: '', model, ms, status: res.status, error: `HTTP ${res.status} ${body.error?.status ?? ''}`.trim() };
    const text = (body.candidates?.[0]?.content?.parts ?? [])
      .filter((p) => !p.thought)
      .map((p) => p.text ?? '')
      .join('');
    return { ok: text.length > 0, text, model, ms, status: res.status, error: text ? undefined : 'empty answer' };
  } catch (e) {
    return { ok: false, text: '', model, ms: Date.now() - started, error: e instanceof Error ? e.name : 'error' };
  }
}

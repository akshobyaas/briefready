/** Browser side of the AI call: POST the client's lines to /api/analyze and check the reply. */

import { AnalyzeResponseSchema, toPoints } from './aiContract';
import type { Point } from './types';

/** The longest the app waits for the AI (both server attempts together) before using the rules. */
export const AI_WAIT_MS = 12_000;

export type AiFetchResult = { ok: true; points: Point[] } | { ok: false; error: string; rateLimited?: boolean };

/** `context`: for a client reply, the questions it answers (sent as context, never quoted). */
export async function fetchAiPoints(clientText: string, signal?: AbortSignal, context?: string[]): Promise<AiFetchResult> {
  let res: Response;
  try {
    res = await fetch('/api/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(context?.length ? { text: clientText, context } : { text: clientText }),
      signal: signal ?? AbortSignal.timeout(AI_WAIT_MS),
    });
  } catch (e) {
    if (e instanceof Error && e.name === 'AbortError') throw e;
    return { ok: false, error: 'could not reach the AI service' };
  }
  if (res.status === 429) return { ok: false, error: 'too many AI reviews in a short time', rateLimited: true };
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    return { ok: false, error: res.status === 404 ? 'the AI service is not available here' : `the server replied with HTTP ${res.status}` };
  }
  const parsed = AnalyzeResponseSchema.safeParse(body);
  if (!parsed.success) return { ok: false, error: 'the AI service sent an unexpected reply' };
  if ('error' in parsed.data) return { ok: false, error: parsed.data.error.replace(/^AI review failed:\s*/i, '').replace(/\.$/, '') };
  return { ok: true, points: toPoints(parsed.data.points) };
}

import { describe, expect, it, vi } from 'vitest';
import { analyzeWithGemini } from './gemini';

const reply = (text: string, status = 200) =>
  new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }), { status });

const valid = JSON.stringify({
  points: [{ label: 'Confirmed', decision: '1', statement: 'Site for a bakery; call [phone 1]', quote: 'call [phone 1]' }],
});

const TEXT = 'Need a site for my bakery, call 98450 12345';

describe('analyzeWithGemini', () => {
  it('masks contacts before sending and restores them in the result', async () => {
    const fetchImpl = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => reply(valid));
    const r = await analyzeWithGemini(TEXT, { apiKey: 'k', fetchImpl: fetchImpl as typeof fetch });
    const init = fetchImpl.mock.calls[0][1]!;
    const sent = String(init.body);
    expect(sent).not.toContain('98450');
    expect(sent).toContain('[phone 1]');
    expect(sent).toContain('"responseMimeType":"application/json"');
    expect((init.headers as Record<string, string>)['x-goog-api-key']).toBe('k');
    expect(String(fetchImpl.mock.calls[0][0])).not.toContain('k=');
    expect(r).toMatchObject({ ok: true, points: [{ quote: 'call 98450 12345' }] });
  });

  it('retries once when the output is invalid', async () => {
    const fetchImpl = vi.fn().mockResolvedValueOnce(reply('not json')).mockResolvedValueOnce(reply(valid));
    const r = await analyzeWithGemini(TEXT, { apiKey: 'k', fetchImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(r.ok).toBe(true);
  });

  it('gives up after the second invalid output', async () => {
    const fetchImpl = vi.fn(async () => reply('{"points": "nope"}'));
    const r = await analyzeWithGemini(TEXT, { apiKey: 'k', fetchImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(r).toMatchObject({ ok: false });
  });

  it('does not retry a bad key, but retries a server error', async () => {
    const bad = vi.fn(async () => new Response('{}', { status: 403 }));
    expect(await analyzeWithGemini(TEXT, { apiKey: 'k', fetchImpl: bad })).toMatchObject({ ok: false, error: expect.stringContaining('403') });
    expect(bad).toHaveBeenCalledTimes(1);
    const flaky = vi.fn().mockResolvedValueOnce(new Response('{}', { status: 503 })).mockResolvedValueOnce(reply(valid));
    expect((await analyzeWithGemini(TEXT, { apiKey: 'k', fetchImpl: flaky })).ok).toBe(true);
  });

  it('never throws on network failure', async () => {
    const down = vi.fn(async () => {
      throw new TypeError('fetch failed');
    });
    expect(await analyzeWithGemini(TEXT, { apiKey: 'k', fetchImpl: down })).toMatchObject({ ok: false });
    expect(down).toHaveBeenCalledTimes(2);
  });

  it('switches to the fallback model when the main one is overloaded', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: { status: 'UNAVAILABLE' } }), { status: 503 }))
      .mockResolvedValueOnce(reply(valid));
    const r = await analyzeWithGemini(TEXT, { apiKey: 'k', model: 'main-flash', fallbackModel: 'lite-flash', fetchImpl });
    expect(String(fetchImpl.mock.calls[0][0])).toContain('/main-flash:generateContent');
    expect(String(fetchImpl.mock.calls[1][0])).toContain('/lite-flash:generateContent');
    expect(r).toMatchObject({ ok: true, model: 'lite-flash' });
  });

  it('retries invalid output on the same model', async () => {
    const fetchImpl = vi.fn().mockResolvedValueOnce(reply('oops')).mockResolvedValueOnce(reply(valid));
    await analyzeWithGemini(TEXT, { apiKey: 'k', model: 'main-flash', fetchImpl });
    expect(String(fetchImpl.mock.calls[1][0])).toContain('/main-flash:');
  });

  it('moves to the fallback model when the main one is too slow', async () => {
    const fetchImpl = vi.fn((_url: string | URL | Request, init?: RequestInit) =>
      String(_url).includes('/slow-flash:')
        ? new Promise<Response>((_, reject) => init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason)))
        : Promise.resolve(reply(valid)),
    );
    const r = await analyzeWithGemini(TEXT, { apiKey: 'k', model: 'slow-flash', fallbackModel: 'lite-flash', timeoutMs: 50, fetchImpl: fetchImpl as typeof fetch });
    expect(r).toMatchObject({ ok: true, model: 'lite-flash' });
  });

  it('uses low thinking for Flash and minimal for Flash-Lite', async () => {
    const fetchImpl = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => reply(valid));
    await analyzeWithGemini(TEXT, { apiKey: 'k', model: 'gemini-3.8-flash', fetchImpl: fetchImpl as typeof fetch });
    await analyzeWithGemini(TEXT, { apiKey: 'k', model: 'gemini-3.5-flash-lite', fetchImpl: fetchImpl as typeof fetch });
    const levels = fetchImpl.mock.calls.map((c) => JSON.parse(String(c[1]!.body)).generationConfig.thinkingConfig.thinkingLevel);
    expect(levels).toEqual(['low', 'minimal']);
  });

  describe('total time cap', () => {
    // a fake Gemini that never answers until the request is aborted
    const hang = vi.fn(
      (_url: string | URL | Request, init?: RequestInit) =>
        new Promise<Response>((_, reject) => init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason))),
    );

    it('gives both attempts together no more than the total time', async () => {
      hang.mockClear();
      const t0 = Date.now();
      const r = await analyzeWithGemini(TEXT, { apiKey: 'k', timeoutMs: 150, totalMs: 400, fetchImpl: hang as typeof fetch });
      const took = Date.now() - t0;
      expect(r).toMatchObject({ ok: false, error: expect.stringContaining('took too long') });
      expect(hang).toHaveBeenCalledTimes(2);
      expect(took).toBeGreaterThanOrEqual(380);
      expect(took).toBeLessThan(700);
    });

    it('skips the retry when there is no time left for it', async () => {
      hang.mockClear();
      const r = await analyzeWithGemini(TEXT, { apiKey: 'k', timeoutMs: 400, totalMs: 400, fetchImpl: hang as typeof fetch });
      expect(hang).toHaveBeenCalledTimes(1);
      expect(r).toMatchObject({ ok: false, error: expect.stringContaining('no time left') });
    });

    it('defaults to 11 s in total, within the 12 s the browser waits', async () => {
      const { TOTAL_TIMEOUT_MS, MAIN_TIMEOUT_MS } = await import('./gemini');
      const { AI_WAIT_MS } = await import('./aiClient');
      expect(TOTAL_TIMEOUT_MS).toBeLessThan(AI_WAIT_MS);
      expect(MAIN_TIMEOUT_MS).toBeLessThan(TOTAL_TIMEOUT_MS);
      expect(AI_WAIT_MS).toBe(12_000);
    });
  });
});

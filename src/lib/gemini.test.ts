import { afterEach, describe, expect, it, vi } from 'vitest';
import { analyzeWithGemini, DEFAULT_FALLBACK_MODEL, DEFAULT_MODEL, MAX_OUTPUT_TOKENS, type AttemptLog } from './gemini';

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

    it('server tries < browser wait (25 s) < Vercel limit, and the fallback gets a fair share', async () => {
      const { TOTAL_TIMEOUT_MS, MAIN_TIMEOUT_MS } = await import('./gemini');
      const { AI_WAIT_MS } = await import('./aiClient');
      const { config } = await import('../../api/analyze');
      expect(AI_WAIT_MS).toBe(25_000);
      expect(TOTAL_TIMEOUT_MS).toBeLessThan(AI_WAIT_MS);
      expect(config.maxDuration * 1000).toBeGreaterThan(AI_WAIT_MS);
      expect(TOTAL_TIMEOUT_MS - MAIN_TIMEOUT_MS).toBeGreaterThanOrEqual(10_000);
    });
  });

  describe('smart retry', () => {
    const models = (f: ReturnType<typeof vi.fn>) => f.mock.calls.map((c) => String(c[0]).match(/models\/(.+):/)![1]);
    const opts = { apiKey: 'k', model: 'main-flash', fallbackModel: 'lite-flash' };
    const status = (code: number) => new Response('{}', { status: code });

    it.each([500, 502, 503, 504])('HTTP %i: tries the fallback model once', async (code) => {
      const fetchImpl = vi.fn().mockResolvedValueOnce(status(code)).mockResolvedValueOnce(reply(valid));
      expect(await analyzeWithGemini(TEXT, { ...opts, fetchImpl })).toMatchObject({ ok: true, model: 'lite-flash' });
      expect(models(fetchImpl)).toEqual(['main-flash', 'lite-flash']);
    });

    it('stops after the fallback model fails too', async () => {
      const fetchImpl = vi.fn(async () => status(503));
      expect(await analyzeWithGemini(TEXT, { ...opts, fetchImpl: fetchImpl as typeof fetch })).toMatchObject({ ok: false });
      expect(models(fetchImpl)).toEqual(['main-flash', 'lite-flash']);
    });

    it('HTTP 429: no second call, and says it was rate limited', async () => {
      const fetchImpl = vi.fn(async () => status(429));
      expect(await analyzeWithGemini(TEXT, { ...opts, fetchImpl: fetchImpl as typeof fetch })).toMatchObject({ ok: false, rateLimited: true });
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    });

    it('a 429 from the fallback model is also reported as rate limited', async () => {
      const fetchImpl = vi.fn().mockResolvedValueOnce(status(503)).mockResolvedValueOnce(status(429));
      expect(await analyzeWithGemini(TEXT, { ...opts, fetchImpl })).toMatchObject({ ok: false, rateLimited: true });
      expect(fetchImpl).toHaveBeenCalledTimes(2);
    });

    it('a timeout while the body is still arriving counts as a timeout, so the fallback model is tried', async () => {
      const stalled = (init?: RequestInit) =>
        new Response(new ReadableStream({ start: (c) => init!.signal!.addEventListener('abort', () => c.error(init!.signal!.reason)) }));
      const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => (String(url).includes('main-flash') ? stalled(init) : reply(valid)));
      const seen: string[] = [];
      const r = await analyzeWithGemini(TEXT, { ...opts, timeoutMs: 50, fetchImpl: fetchImpl as typeof fetch, onAttempt: (a) => seen.push(a.outcome) });
      expect(r).toMatchObject({ ok: true, model: 'lite-flash' });
      expect(seen).toEqual(['timeout', 'ok']);
    });
  });

  it('caps the output tokens', async () => {
    const fetchImpl = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => reply(valid));
    await analyzeWithGemini(TEXT, { apiKey: 'k', fetchImpl: fetchImpl as typeof fetch });
    expect(JSON.parse(String(fetchImpl.mock.calls[0][1]!.body)).generationConfig.maxOutputTokens).toBe(MAX_OUTPUT_TOKENS);
  });

  it('logs model, time and outcome of each call, and never the client text', async () => {
    const fetchImpl = vi.fn().mockResolvedValueOnce(new Response('{}', { status: 503 })).mockResolvedValueOnce(reply(valid));
    const logs: AttemptLog[] = [];
    await analyzeWithGemini(TEXT, { apiKey: 'secret-key', fetchImpl, onAttempt: (a) => logs.push(a) });
    expect(logs).toMatchObject([
      { attempt: 1, model: DEFAULT_MODEL, outcome: 'server_error', status: 503 },
      { attempt: 2, model: DEFAULT_FALLBACK_MODEL, outcome: 'ok', status: 200 },
    ]);
    expect(logs.every((l) => l.ms >= 0)).toBe(true);
    expect(JSON.stringify(logs)).not.toMatch(/bakery|98450|phone|secret-key/);
  });
});

describe('POST /api/analyze', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });
  const post = async (geminiStatus: number) => {
    const { POST } = await import('../../api/analyze');
    vi.stubEnv('GEMINI_API_KEY', 'k');
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: geminiStatus })));
    const printed = [vi.spyOn(console, 'log'), vi.spyOn(console, 'error')].map((s) => s.mockImplementation(() => {}));
    const res = await POST(new Request('http://localhost/api/analyze', { method: 'POST', body: JSON.stringify({ text: TEXT }) }));
    return { res, printed: JSON.stringify(printed.flatMap((s) => s.mock.calls)) };
  };

  it("passes Gemini's 429 on, so the app shows the existing rate-limit notice", async () => {
    const { res } = await post(429);
    expect(res.status).toBe(429);
    expect(await res.json()).toMatchObject({ rateLimited: true });
  });

  it('logs the failure without the client text', async () => {
    const { res, printed } = await post(503);
    expect(res.status).toBe(502);
    expect(printed).toContain('server_error');
    expect(printed).not.toMatch(/bakery|98450/);
  });
});

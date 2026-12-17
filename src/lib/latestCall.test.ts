import { describe, expect, it, vi } from 'vitest';
import { LatestCall, repeatGuard } from './latestCall';

/** A call the test answers by hand. It ignores the abort signal, like a response already on its way. */
function manual<T>() {
  let answer!: (v: T) => void;
  let fail!: (e: Error) => void;
  let signal!: AbortSignal;
  const result = new Promise<T>((res, rej) => {
    answer = res;
    fail = rej;
  });
  const task = (s: AbortSignal) => {
    signal = s;
    return result;
  };
  return { task, answer, fail, signal: () => signal };
}

describe('LatestCall: only the newest AI call counts', () => {
  it('returns the answer of a call that nothing replaced', async () => {
    const a = manual<string>();
    const run = new LatestCall().run(a.task, 1000, 'timed out');
    a.answer('A');
    expect(await run).toBe('A');
  });

  it('cancels the running call when a newer one starts', async () => {
    const calls = new LatestCall();
    const [a, b] = [manual<string>(), manual<string>()];
    void calls.run(a.task, 1000, 'timed out');
    void calls.run(b.task, 1000, 'timed out');
    expect(a.signal().aborted).toBe(true);
    expect(b.signal().aborted).toBe(false);
  });

  it('ignores a late answer, whether it arrives before or after the newer one', async () => {
    for (const lateFirst of [true, false]) {
      const calls = new LatestCall();
      const [a, b] = [manual<string>(), manual<string>()];
      const runA = calls.run(a.task, 1000, 'timed out');
      const runB = calls.run(b.task, 1000, 'timed out');
      for (const answer of lateFirst ? [() => a.answer('A'), () => b.answer('B')] : [() => b.answer('B'), () => a.answer('A')]) answer();
      expect(await runA).toBeNull();
      expect(await runB).toBe('B');
    }
  });

  it('ignores the answer and the error of a cancelled call', async () => {
    const calls = new LatestCall();
    const a = manual<string>();
    const runA = calls.run(a.task, 1000, 'timed out');
    calls.cancel();
    expect(a.signal().aborted).toBe(true);
    a.answer('A');
    expect(await runA).toBeNull();

    const b = manual<string>();
    const runB = calls.run(b.task, 1000, 'timed out');
    calls.cancel();
    b.fail(new Error('aborted'));
    expect(await runB).toBeNull();
  });

  it('aborts after the time limit and returns the fallback', async () => {
    vi.useFakeTimers();
    try {
      const task = (s: AbortSignal) => new Promise<string>((_, rej) => s.addEventListener('abort', () => rej(new Error('aborted'))));
      const run = new LatestCall().run(task, 1000, 'timed out');
      await vi.advanceTimersByTimeAsync(1000);
      expect(await run).toBe('timed out');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('repeatGuard: a double-click is one action', () => {
  it('flags the same input again within the window, also while a key is held down', () => {
    let now = 0;
    const isRepeat = repeatGuard(700, () => now);
    expect(isRepeat('x')).toBe(false);
    for (now of [100, 600, 1200]) expect(isRepeat('x')).toBe(true);
  });

  it('lets a deliberate second click through', () => {
    let now = 0;
    const isRepeat = repeatGuard(700, () => now);
    isRepeat('x');
    now = 701;
    expect(isRepeat('x')).toBe(false);
  });

  it('never blocks different input', () => {
    const isRepeat = repeatGuard(700, () => 0);
    isRepeat('x');
    expect(isRepeat('y')).toBe(false);
  });
});

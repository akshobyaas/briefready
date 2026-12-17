/**
 * Keeps background AI calls safe while the user keeps working: starting a new call cancels the one
 * before, and the answer of a cancelled or replaced call is never returned, even if it still arrives.
 */
export class LatestCall {
  private current: AbortController | null = null;

  /** Stop the running call, if any. Its answer is ignored. */
  cancel(): void {
    const old = this.current;
    this.current = null;
    old?.abort();
  }

  /** The task's answer, `fallback` if it failed or took longer than `waitMs`, or null if it no longer counts. */
  async run<T>(task: (signal: AbortSignal) => Promise<T>, waitMs: number, fallback: T): Promise<T | null> {
    this.cancel();
    const controller = new AbortController();
    this.current = controller;
    const timer = setTimeout(() => controller.abort(), waitMs);
    let answer = fallback;
    try {
      answer = await task(controller.signal);
    } catch {
      // failed or timed out: the fallback
    } finally {
      clearTimeout(timer);
    }
    if (this.current !== controller) return null;
    this.current = null;
    return answer;
  }
}

/** Longer than a double-click, shorter than a deliberate second click. */
const REPEAT_MS = 700;

/** True when the same input comes again right after the last time: a double-click or a held key. */
export function repeatGuard(windowMs = REPEAT_MS, now: () => number = Date.now): (input: string) => boolean {
  let last: { input: string; at: number } | null = null;
  return (input) => {
    const at = now();
    const repeat = last !== null && last.input === input && at - last.at < windowMs;
    last = { input, at };
    return repeat;
  };
}

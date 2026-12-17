/**
 * A simple per-visitor limit for the AI function: at most `limit` calls in a sliding `windowMs`.
 * In memory, per server instance, so it is a brake on bursts, not an exact quota. Pure apart from
 * its own state; the clock is passed in.
 */
export class RateLimiter {
  private hits = new Map<string, number[]>();

  constructor(
    readonly limit = 20,
    readonly windowMs = 10 * 60_000,
    /** Visitors remembered at most; the least recently seen are forgotten first. */
    readonly maxVisitors = 5000,
  ) {}

  get size(): number {
    return this.hits.size;
  }

  /** Records one call. ok false (with seconds to wait) when the visitor is over the limit. */
  take(visitor: string, now = Date.now()): { ok: boolean; retryAfterS: number } {
    const recent = (this.hits.get(visitor) ?? []).filter((t) => now - t < this.windowMs);
    if (recent.length >= this.limit) {
      this.touch(visitor, recent);
      return { ok: false, retryAfterS: Math.max(1, Math.ceil((recent[0] + this.windowMs - now) / 1000)) };
    }
    recent.push(now);
    this.touch(visitor, recent);
    return { ok: true, retryAfterS: 0 };
  }

  private touch(visitor: string, times: number[]) {
    // re-insert so Map order is "least recently seen first"
    this.hits.delete(visitor);
    this.hits.set(visitor, times);
    while (this.hits.size > this.maxVisitors) this.hits.delete(this.hits.keys().next().value!);
  }
}

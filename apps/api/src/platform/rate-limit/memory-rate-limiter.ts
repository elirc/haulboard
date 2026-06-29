import { RateLimiter, type RateLimit, type RateLimitResult } from './rate-limiter';

/** Counts inside one process. For tests; the API runs as several processes. */
export class MemoryRateLimiter extends RateLimiter {
  private readonly windows = new Map<string, { used: number; endsAt: number }>();

  async hit(key: string, { limit, windowMs }: RateLimit): Promise<RateLimitResult> {
    const now = Date.now();
    let window = this.windows.get(key);
    if (!window || window.endsAt <= now) {
      window = { used: 0, endsAt: now + windowMs };
      this.windows.set(key, window);
    }
    const allowed = window.used < limit;
    if (allowed) window.used += 1;
    return { allowed, remaining: limit - window.used, resetMs: window.endsAt - now };
  }

  async giveBack(key: string): Promise<void> {
    const window = this.windows.get(key);
    if (!window) return;
    window.used -= 1;
    if (window.used <= 0) this.windows.delete(key);
  }
}

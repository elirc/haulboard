export interface RateLimit {
  /** Hits allowed in one window. */
  limit: number;
  windowMs: number;
}

export interface RateLimitResult {
  allowed: boolean;
  /** Hits left in this window. */
  remaining: number;
  /** Time until the window ends and counting starts again. */
  resetMs: number;
}

/**
 * Counts hits per key in a fixed window that starts with the first hit. Hits over
 * the limit are refused and not counted, so waiting always helps.
 */
export abstract class RateLimiter {
  abstract hit(key: string, rule: RateLimit): Promise<RateLimitResult>;
  /** Takes one hit off again. Does nothing when the window has ended. */
  abstract giveBack(key: string): Promise<void>;
}

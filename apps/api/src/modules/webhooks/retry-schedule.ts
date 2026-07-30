const MINUTE_MS = 60_000;

/** The wait after the first failed try, the second, and so on. Promised in the docs. */
const WAITS_MS = [1, 5, 30, 120, 720].map((minutes) => minutes * MINUTE_MS);

export const MAX_ATTEMPTS = WAITS_MS.length + 1;

/** A receiver may ask for more time, but not for so much that nobody remembers the event. */
const MAX_RETRY_AFTER_MS = 12 * 60 * MINUTE_MS;

/** When to try again after `attempts` failed tries, or null when that was the last one. */
export function nextTryAt(
  attempts: number,
  retryAfterMs: number | null,
  now: Date,
  random = Math.random,
): Date | null {
  const waitMs = WAITS_MS[attempts - 1];
  if (waitMs === undefined) return null;
  // Spread out, so that all that failed together does not come back together.
  const spreadMs = waitMs * (1 + random() * 0.2);
  const askedMs = Math.min(retryAfterMs ?? 0, MAX_RETRY_AFTER_MS);
  return new Date(now.getTime() + Math.round(Math.max(spreadMs, askedMs)));
}

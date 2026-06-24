const WINDOW_MS = 60_000;

/** Allows a number of calls in any 60 seconds. Refused calls do not count. */
export class RateLimiter {
  private taken: number[] = [];

  /** Returns 0 when the call may pass, or how long to wait. A limit of 0 allows everything. */
  take(limit: number, now: Date): number {
    if (limit === 0) return 0;
    const time = now.getTime();
    this.taken = this.taken.filter((earlier) => earlier > time - WINDOW_MS);
    if (this.taken.length < limit) {
      this.taken.push(time);
      return 0;
    }
    // Counted from the end, because the limit can be lowered while calls are in the window.
    const blocking = this.taken[this.taken.length - limit] ?? time;
    return blocking + WINDOW_MS - time;
  }

  clear(): void {
    this.taken = [];
  }
}

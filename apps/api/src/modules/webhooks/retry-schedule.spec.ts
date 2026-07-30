import { MAX_ATTEMPTS, nextTryAt } from './retry-schedule';

const now = new Date('2026-07-14T09:00:00.000Z');
const minutesAfter = (attempts: number, retryAfterMs: number | null, random = 0) => {
  const next = nextTryAt(attempts, retryAfterMs, now, () => random);
  return next && (next.getTime() - now.getTime()) / 60_000;
};

describe('nextTryAt', () => {
  it('follows the schedule that we promise, and then stops', () => {
    const waits = [1, 2, 3, 4, 5, 6].map((attempts) => minutesAfter(attempts, null));
    expect(waits).toEqual([1, 5, 30, 120, 720, null]);
    expect(MAX_ATTEMPTS).toBe(6);
  });

  it('adds up to 20%', () => {
    expect(minutesAfter(2, null, 1)).toBe(6);
  });

  it('waits longer when the receiver asks for it, but never more than 12 hours', () => {
    expect(minutesAfter(1, 10 * 60_000)).toBe(10);
    expect(minutesAfter(3, 10 * 60_000)).toBe(30);
    expect(minutesAfter(1, 7 * 24 * 60 * 60_000)).toBe(720);
  });

  it('does not get an extra try because the receiver asks for time', () => {
    expect(minutesAfter(6, 60_000)).toBeNull();
  });
});

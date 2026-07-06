import { retryAfterMs } from './retry-after';

describe('retryAfterMs', () => {
  const now = Date.parse('2026-07-14T13:00:00Z');

  it.each([
    ['3', 3_000],
    ['0', 0],
    ['Tue, 14 Jul 2026 13:00:30 GMT', 30_000],
    ['Tue, 14 Jul 2026 12:00:00 GMT', 0],
    ['soon', null],
    ['', null],
    [null, null],
  ])('reads %p', (header, expected) => {
    expect(retryAfterMs(header, now)).toBe(expected);
  });
});

import { afterQuietHours } from './quiet-hours';

const after = (now: string, timeZone: string) =>
  afterQuietHours(new Date(now), timeZone).toISOString();

describe('afterQuietHours', () => {
  it.each([
    ['08:00', '2026-07-15T12:00:00.000Z'],
    ['13:20', '2026-07-15T17:20:05.000Z'],
    ['20:59', '2026-07-16T00:59:59.000Z'],
  ])('lets a text go at %s', (_local, now) => {
    expect(after(now, 'America/New_York')).toBe(now);
  });

  it.each([
    ['21:00', '2026-07-16T01:00:00.000Z'],
    ['23:47', '2026-07-16T03:47:12.000Z'],
    ['07:59', '2026-07-16T11:59:59.000Z'],
  ])('holds a text from %s until 08:00', (_local, now) => {
    expect(after(now, 'America/New_York')).toBe('2026-07-16T12:00:00.000Z');
  });

  it('asks the clock of the recipient, not ours', () => {
    const now = '2026-07-15T17:00:00.000Z';
    expect(after(now, 'America/Los_Angeles')).toBe(now);
    // 22:30 in India, which is five and a half hours ahead of UTC.
    expect(after(now, 'Asia/Kolkata')).toBe('2026-07-16T02:30:00.000Z');
  });

  it('ends at 08:00 by the clock in the nights when the clock changes', () => {
    const [marchNight, novemberNight] = ['2026-03-08T03:00:00.000Z', '2026-11-01T02:00:00.000Z'];
    expect(after(marchNight, 'America/New_York')).toBe('2026-03-08T12:00:00.000Z');
    expect(after(novemberNight, 'America/New_York')).toBe('2026-11-01T13:00:00.000Z');
  });
});

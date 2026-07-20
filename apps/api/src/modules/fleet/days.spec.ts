import { dayIn, formatDay, parseDay } from './days';

describe('days', () => {
  it('reads and writes a day without moving it', () => {
    expect(formatDay(parseDay('2026-07-15'))).toBe('2026-07-15');
  });

  it('knows that it is not the same day everywhere', () => {
    const evening = new Date('2026-07-16T03:30:00.000Z');
    expect(dayIn('UTC', evening)).toBe('2026-07-16');
    expect(dayIn('America/Chicago', evening)).toBe('2026-07-15');
    expect(dayIn('Asia/Tokyo', new Date('2026-12-31T15:00:00.000Z'))).toBe('2027-01-01');
  });
});

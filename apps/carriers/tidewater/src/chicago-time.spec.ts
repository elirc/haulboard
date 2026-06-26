import { fromChicago, toChicago } from './chicago-time';

describe('Chicago time', () => {
  it.each([
    ['in summer', '2026-07-14T18:05:59Z', '2026-07-14 13:05'],
    ['in winter', '2026-12-01T06:00:00Z', '2026-12-01 00:00'],
    ['on the day before in UTC', '2026-07-15T04:59:00Z', '2026-07-14 23:59'],
  ])('is written without seconds %s', (_case, utc, local) => {
    expect(toChicago(new Date(utc))).toBe(local);
  });

  it.each([
    ['in summer', '2026-07-14 13:05', '2026-07-14T18:05:00.000Z'],
    ['in winter', '2026-12-01 00:00', '2026-12-01T06:00:00.000Z'],
    ['the first time when an hour happens twice', '2026-11-01 01:30', '2026-11-01T06:30:00.000Z'],
    ['after the hour that happens twice', '2026-11-01 02:00', '2026-11-01T08:00:00.000Z'],
  ])('is read %s', (_case, local, utc) => {
    expect(fromChicago(local).toISOString()).toBe(utc);
  });
});

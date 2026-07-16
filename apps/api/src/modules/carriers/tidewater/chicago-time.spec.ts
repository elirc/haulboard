import { fromChicagoTime, toChicagoTime } from './chicago-time';

describe('Chicago time', () => {
  it.each([
    ['in summer', '2026-07-14 13:05', '2026-07-14T18:05:00.000Z'],
    ['in winter', '2026-12-14 13:05', '2026-12-14T19:05:00.000Z'],
    ['around midnight', '2026-07-14 00:30', '2026-07-14T05:30:00.000Z'],
    ['on New Year', '2025-12-31 23:59', '2026-01-01T05:59:00.000Z'],
    ['just before the clocks go forward', '2026-03-08 01:59', '2026-03-08T07:59:00.000Z'],
    ['just after the clocks go forward', '2026-03-08 03:00', '2026-03-08T08:00:00.000Z'],
    ['just before the hour that happens twice', '2026-11-01 00:59', '2026-11-01T05:59:00.000Z'],
    ['in the hour that happens twice', '2026-11-01 01:30', '2026-11-01T06:30:00.000Z'],
    ['just after it', '2026-11-01 02:00', '2026-11-01T08:00:00.000Z'],
  ])('is read %s', (_when, text, moment) => {
    expect(fromChicagoTime(text)?.toISOString()).toBe(moment);
    expect(toChicagoTime(new Date(moment))).toBe(text);
  });

  it('is the same text for both of the hours that happen twice', () => {
    expect(toChicagoTime(new Date('2026-11-01T07:30:00Z'))).toBe('2026-11-01 01:30');
  });

  it('drops the seconds', () => {
    expect(toChicagoTime(new Date('2026-07-14T18:05:59Z'))).toBe('2026-07-14 13:05');
  });

  it.each(['2026-07-14', '2026-13-01 10:00', '2026-07-14T13:05', '2026-03-08 02:30', 'soon', ''])(
    'refuses %p',
    (text) => {
      expect(fromChicagoTime(text)).toBeNull();
    },
  );
});

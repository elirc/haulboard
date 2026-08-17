import { formatDay, formatDimensions, formatMoney, formatWeight, startOfDay } from './format';

it('writes amounts in the units people use', () => {
  expect(formatWeight(12_440)).toBe('12.4 kg');
  expect(formatDimensions(600, 400, 305)).toBe('60 × 40 × 30.5 cm');
  expect(formatMoney(123_450, 'USD')).toBe('$1,234.50');
});

it('keeps a calendar day, also west of London', () => {
  // As a moment, this is still 30 August in Chicago.
  expect(formatDay('2026-08-31')).toBe('Aug 31, 2026');
});

describe('startOfDay', () => {
  it('is midnight on this device, today or some days later', () => {
    expect(startOfDay('2026-07-31')).toBe(new Date(2026, 6, 31).toISOString());
    expect(startOfDay('2026-07-31', 1)).toBe(new Date(2026, 7, 1).toISOString());
  });

  it('ignores what is not a date', () => {
    expect(startOfDay('')).toBeUndefined();
    expect(startOfDay('last week')).toBeUndefined();
  });
});

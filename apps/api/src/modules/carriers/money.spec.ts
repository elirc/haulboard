import { decimalToCents } from './money';

describe('decimalToCents', () => {
  it.each([
    ['184.20', 18420],
    ['1.15', 115],
    ['0.07', 7],
    ['0.00', 0],
  ])('reads %s', (amount, cents) => {
    expect(decimalToCents.parse(amount)).toBe(cents);
  });

  it.each(['184', '184.2', '184.205', '1,184.20', '-1.00', '1e3', ''])('refuses %p', (amount) => {
    expect(decimalToCents.safeParse(amount).success).toBe(false);
  });
});

import { splitAgreedPrice } from './agreed-price';

describe('splitAgreedPrice', () => {
  it('gives the parts of the card when the card still has the agreed price', () => {
    const card = { fuelCents: 125, totalCents: 1125 };
    expect(splitAgreedPrice(1125, card)).toEqual({ baseCents: 1000, fuelCents: 125 });
  });

  it('has no fuel part when the card has no surcharge', () => {
    const card = { fuelCents: 0, totalCents: 1000 };
    expect(splitAgreedPrice(999, card)).toEqual({ baseCents: 999, fuelCents: 0 });
  });

  it('never adds or loses a cent', () => {
    const card = { fuelCents: 137, totalCents: 1233 };
    for (let agreed = 0; agreed <= 5000; agreed++) {
      const { baseCents, fuelCents } = splitAgreedPrice(agreed, card);
      expect(baseCents + fuelCents).toBe(agreed);
      expect(Math.min(baseCents, fuelCents)).toBeGreaterThanOrEqual(0);
    }
  });
});

import type { ServiceLevel } from '@haulboard/db';
import { PricingService, type PriceRequest } from './pricing.service';
import type { RateCardsRepository, RateCardWithLines } from './rate-cards.repository';

interface Line {
  zone: number;
  maxWeightLb: number;
  priceCents: number;
}

/** A pricing service with one rate card for every customer and day. */
function pricingWith(lines: Line[], fuelSurchargeBps = 0) {
  const card = { id: 'card-1', currency: 'USD', fuelSurchargeBps, lines };
  const findForPricing = jest.fn(async () => card as unknown as RateCardWithLines);
  const cards = { findForPricing } as unknown as RateCardsRepository;
  return { pricing: new PricingService(cards), findForPricing };
}

const everyZone = (maxWeightLb: number, priceCents: number): Line[] =>
  [1, 2, 3, 4, 5, 6, 7, 8].map((zone) => ({ zone, maxWeightLb, priceCents }));

/** Small enough that its size never matters. */
const parcel = (weightGrams: number, sideMm = 50) => ({
  weightGrams,
  lengthMm: sideMm,
  widthMm: sideMm,
  heightMm: sideMm,
});

const request = (overrides: Partial<PriceRequest> = {}): PriceRequest => ({
  customerId: 'acct-a',
  currency: 'USD',
  serviceLevel: 'standard' as ServiceLevel,
  origin: { postalCode: '10001', country: 'US' },
  destination: { postalCode: '60601', country: 'US' },
  parcels: [parcel(1000)],
  ...overrides,
});

const between = (from: string, to: string) =>
  request({
    origin: { postalCode: from, country: 'US' },
    destination: { postalCode: to, country: 'US' },
  });

describe('PricingService', () => {
  describe('zones', () => {
    const { pricing } = pricingWith(everyZone(100, 1000));

    it.each([
      ['10001', '10044', 1, 'the same three digits'],
      ['10001', '19103', 2, 'the same first digit'],
      ['10001', '02108', 3, 'a neighbour'],
      ['10001', '60601', 5, 'half the country'],
      ['10001', '94105', 8, 'coast to coast'],
      ['98101', '99501', 8, 'Alaska, which shares a first digit with Seattle'],
      ['90001', '96813', 8, 'Hawaii'],
      ['99501', '96813', 8, 'Alaska to Hawaii'],
      ['02108', '00901', 8, 'Puerto Rico'],
      ['99501', '99701', 2, 'within Alaska'],
      ['10001-1234', '60601', 5, 'ZIP+4'],
    ])('from %s to %s is zone %i (%s)', async (from, to, zone) => {
      expect((await pricing.price(between(from, to))).zone).toBe(zone);
      expect((await pricing.price(between(to, from))).zone).toBe(zone);
    });
  });

  describe('billable weight', () => {
    const { pricing } = pricingWith(everyZone(5000, 1000));
    const billed = async (...parcels: PriceRequest['parcels']) =>
      (await pricing.price(request({ parcels }))).parcels.map((p) => p.billableWeightLb);

    it('rounds the actual weight up to whole pounds, with at least one', async () => {
      // 100 g, 454 g (one pound), 2,268 g (five pounds), 2,300 g (a little over five)
      expect(await billed(parcel(100), parcel(454), parcel(2268), parcel(2300))).toEqual([
        1, 1, 5, 6,
      ]);
    });

    it('uses the size of a large, light parcel', async () => {
      // 12 x 12 x 12 inches / 139 = 12.4
      expect(await billed(parcel(1000, 305))).toEqual([13]);
    });

    it('uses the weight of a small, heavy parcel', async () => {
      expect(await billed(parcel(20_000, 305))).toEqual([45]);
    });
  });

  it('takes the lightest band that fits, with its top included', async () => {
    const { pricing } = pricingWith([...everyZone(5, 900), ...everyZone(10, 1400)]);
    const price = await pricing.price(
      request({ parcels: [parcel(2268), parcel(2300), parcel(4536)] }),
    );
    expect(price.parcels.map((p) => p.priceCents)).toEqual([900, 1400, 1400]);
  });

  it('adds up the parcels and puts the fuel surcharge on the sum', async () => {
    const { pricing } = pricingWith(everyZone(10, 1999), 1250);
    const price = await pricing.price(request({ parcels: [parcel(1000), parcel(1000)] }));
    expect(price).toMatchObject({
      rateCardId: 'card-1',
      currency: 'USD',
      baseCents: 3998,
      fuelCents: 500, // 499.75
      totalCents: 4498,
    });
  });

  it('rounds fuel half up, exactly as whole-cent arithmetic does', async () => {
    const wrong: string[] = [];
    for (const bps of [333, 1000, 1250, 1875]) {
      for (let cents = 5; cents <= 20_005; cents += 50) {
        const { pricing } = pricingWith(everyZone(10, cents), bps);
        const { baseCents, fuelCents, totalCents } = await pricing.price(request());
        const expected = Math.floor((cents * bps + 5000) / 10_000);
        if (baseCents !== cents || fuelCents !== expected || totalCents !== cents + expected) {
          wrong.push(`${cents} at ${bps}: ${fuelCents} instead of ${expected}`);
        }
      }
    }
    expect(wrong).toEqual([]);
  });

  it('looks for the card of the day the goods ship, in UTC', async () => {
    const { pricing, findForPricing } = pricingWith(everyZone(10, 1000));
    await pricing.price(request({ shipDate: new Date('2026-07-31T23:30:00-05:00') }));
    expect(findForPricing).toHaveBeenCalledWith({
      customerId: 'acct-a',
      currency: 'USD',
      serviceLevel: 'standard',
      day: new Date('2026-08-01T00:00:00Z'),
    });
  });

  it('says so when no card or no line covers the request', async () => {
    const { pricing, findForPricing } = pricingWith([
      { zone: 5, maxWeightLb: 10, priceCents: 1000 },
    ]);
    await expect(pricing.price(request({ parcels: [parcel(10_000)] }))).rejects.toMatchObject({
      code: 'no_rate',
      message: 'No price for standard, zone 5, 23 lb',
    });
    await expect(pricing.price(between('10001', '94105'))).rejects.toMatchObject({
      code: 'no_rate',
    });
    findForPricing.mockResolvedValueOnce(null as never);
    await expect(pricing.price(request())).rejects.toMatchObject({ code: 'no_rate' });
  });

  it('refuses addresses it cannot price', async () => {
    const { pricing } = pricingWith(everyZone(10, 1000));
    await expect(pricing.price(between('10001', 'ABC'))).rejects.toMatchObject({
      code: 'invalid_input',
      details: [{ path: 'destination.postalCode', message: 'Not a ZIP code' }],
    });
    const abroad = request({ destination: { postalCode: '10115', country: 'DE' } });
    await expect(pricing.price(abroad)).rejects.toMatchObject({ code: 'no_rate' });
    await expect(pricing.price(request({ parcels: [] }))).rejects.toMatchObject({
      code: 'invalid_input',
    });
  });
});

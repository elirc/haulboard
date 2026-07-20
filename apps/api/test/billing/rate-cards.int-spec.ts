import type { CreateRateCardInput, RateCardDetail } from '@haulboard/contracts';
import { createTestApp, type TestApp, type TestClient } from '../support/app';

/** Reserved for testing by ISO 4217, so our default card is nobody else's. */
const TEST_CURRENCY = 'XTS';
const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = Date.now();

/** "2026-07-01", counted from today in UTC. */
const day = (offset: number) => new Date(NOW + offset * DAY_MS).toISOString().slice(0, 10);

describe('rate cards', () => {
  let t: TestApp;
  let billing: TestClient;

  beforeAll(async () => {
    t = await createTestApp();
    billing = await t.as('billing');
    await t.prisma.rateCard.deleteMany({ where: { currency: TEST_CURRENCY } });
  });
  afterAll(() => t.close());

  const card = (
    customerId: string | null,
    overrides: Partial<CreateRateCardInput> = {},
  ): CreateRateCardInput => ({
    customerId,
    name: 'Test prices',
    currency: 'USD',
    validFrom: day(0),
    lines: [{ serviceLevel: 'standard', zone: 5, maxWeightLb: 10, priceCents: 1000 }],
    ...overrides,
  });

  const create = async (body: CreateRateCardInput): Promise<RateCardDetail> =>
    (await billing.post('/api/billing/rate-cards', body).expect(201)).body;

  const customerIn = async (currency: string) => {
    const { id } = await t.createCustomer();
    return t.prisma.customer.update({ where: { id }, data: { currency } });
  };

  const priceCheck = (customerId: string, overrides: object = {}) =>
    billing.post('/api/billing/price-check', {
      customerId,
      serviceLevel: 'standard',
      origin: { postalCode: '10001', country: 'US' },
      destination: { postalCode: '60601', country: 'US' },
      parcels: [{ weightGrams: 1000, lengthMm: 100, widthMm: 100, heightMm: 100 }],
      ...overrides,
    });

  it('creates a card, returns it with its lines and writes the audit log', async () => {
    const customer = await t.createCustomer();
    const lines: CreateRateCardInput['lines'] = [
      { serviceLevel: 'standard', zone: 2, maxWeightLb: 10, priceCents: 1200 },
      { serviceLevel: 'standard', zone: 2, maxWeightLb: 5, priceCents: 900 },
    ];
    const created = await create(card(customer.id, { validTo: day(30), lines }));
    expect(created).toMatchObject({
      customerId: customer.id,
      currency: 'USD',
      validFrom: day(0),
      validTo: day(30),
      fuelSurchargeBps: 0,
      withdrawnAt: null,
      lines: [lines[1], lines[0]],
    });

    const read = await billing.get(`/api/billing/rate-cards/${created.id}`).expect(200);
    expect(read.body).toEqual(created);
    const audit = await t.prisma.auditLog.findMany({ where: { entityId: created.id } });
    expect(audit).toMatchObject([
      { action: 'rate_card.created', actorId: billing.userId, customerId: customer.id },
    ]);
  });

  it('is closed to customers and to other staff', async () => {
    const customer = await t.createCustomer();
    const { id } = await create(card(customer.id));
    for (const client of [await t.as('customer', customer.id), await t.as('dispatcher')]) {
      await client.get('/api/billing/rate-cards').expect(403);
      await client.get(`/api/billing/rate-cards/${id}`).expect(403);
      await client.post('/api/billing/rate-cards', card(customer.id)).expect(403);
      await client.post(`/api/billing/rate-cards/${id}/end`, { validTo: day(1) }).expect(403);
      await client.post(`/api/billing/rate-cards/${id}/withdraw`).expect(403);
      await client.post('/api/billing/price-check', {}).expect(403);
    }
  });

  it('lists in pages and filters by customer and day', async () => {
    const customer = await t.createCustomer();
    for (const offset of [0, 10, 20]) {
      await create(card(customer.id, { validFrom: day(offset), validTo: day(offset + 9) }));
    }
    const list = async (query: string) =>
      (await billing.get(`/api/billing/rate-cards?customerId=${customer.id}&${query}`).expect(200))
        .body;

    const first = await list('pageSize=2');
    const second = await list('pageSize=2&page=2');
    expect(first).toMatchObject({ page: 1, pageSize: 2, total: 3 });
    expect([...first.items, ...second.items].map((c) => c.validFrom)).toEqual([
      day(20),
      day(10),
      day(0),
    ]);
    const active = await list(`activeOn=${day(19)}`);
    expect(active.items.map((c: RateCardDetail) => c.validFrom)).toEqual([day(10)]);

    await billing.get('/api/billing/rate-cards?pageSize=101').expect(422);
    await billing.get('/api/billing/rate-cards?page=0').expect(422);
  });

  it('refuses a card that shares a day with another one of the customer', async () => {
    const customer = await t.createCustomer();
    const first = await create(card(customer.id, { validTo: day(10) }));
    const overlapping = await billing
      .post('/api/billing/rate-cards', card(customer.id, { validFrom: day(10) }))
      .expect(409);
    expect(overlapping.body.error).toMatchObject({
      code: 'rate_card_overlap',
      details: { rateCardId: first.id },
    });

    await create(card(customer.id, { validFrom: day(11) }));
    const other = await t.createCustomer();
    await create(card(other.id, { validFrom: day(10) }));
  });

  it('keeps one of two overlapping cards that are saved at the same time', async () => {
    const customer = await t.createCustomer();
    const answers = await Promise.all(
      [1, 2, 3, 4].map((n) =>
        billing.post('/api/billing/rate-cards', card(customer.id, { name: `Card ${n}` })),
      ),
    );
    expect(answers.map((res) => res.status).sort()).toEqual([201, 409, 409, 409]);
    expect(await t.prisma.rateCard.count({ where: { customerId: customer.id } })).toBe(1);
  });

  it('prices each customer from their own card, and the rest from the default card', async () => {
    const currency = TEST_CURRENCY;
    const [a, b, c] = [
      await customerIn(currency),
      await customerIn(currency),
      await customerIn(currency),
    ];
    const line = (priceCents: number) => [
      { serviceLevel: 'standard' as const, zone: 5, maxWeightLb: 10, priceCents },
    ];
    const standard = await create(card(null, { currency, lines: line(3000) }));
    const forA = await create(
      card(a.id, { currency, lines: line(1000), fuelSurchargeBps: 1000, validTo: day(5) }),
    );
    const forB = await create(card(b.id, { currency, lines: line(2000) }));

    const price = async (customerId: string, extra: object = {}) =>
      (await priceCheck(customerId, extra).expect(200)).body;
    expect(await price(a.id)).toEqual({
      rateCardId: forA.id,
      currency,
      zone: 5,
      baseCents: 1000,
      fuelCents: 100,
      totalCents: 1100,
      parcels: [{ billableWeightLb: 3, priceCents: 1000 }],
    });
    expect(await price(b.id)).toMatchObject({ rateCardId: forB.id, totalCents: 2000 });
    expect(await price(c.id)).toMatchObject({ rateCardId: standard.id, totalCents: 3000 });

    // The last day counts. After it, the default card applies.
    expect(await price(a.id, { shipDate: day(5) })).toMatchObject({ rateCardId: forA.id });
    expect(await price(a.id, { shipDate: day(6) })).toMatchObject({ rateCardId: standard.id });
  });

  it('refuses a card that is not in the currency of the account', async () => {
    const customer = await customerIn('CAD');
    const res = await billing.post('/api/billing/rate-cards', card(customer.id)).expect(422);
    expect(res.body.error).toMatchObject({
      message: 'Test customer is billed in CAD',
      details: [{ path: 'currency' }],
    });
    await create(card(customer.id, { currency: 'CAD' }));
    const price = await priceCheck(customer.id).expect(200);
    expect(price.body).toMatchObject({ currency: 'CAD', totalCents: 1000 });
  });

  it('does not fill a gap in a customer card from the default card', async () => {
    const customer = await t.createCustomer();
    await create(card(customer.id));
    const res = await priceCheck(customer.id, { serviceLevel: 'express' }).expect(422);
    expect(res.body.error.code).toBe('no_rate');
  });

  it('takes back a card with a mistake in it, and lets the right one take its days', async () => {
    const customer = await t.createCustomer();
    const wrong = await create(card(customer.id, { validFrom: day(5), fuelSurchargeBps: 125 }));
    const withdraw = (id: string) => billing.post(`/api/billing/rate-cards/${id}/withdraw`);

    const withdrawn = await withdraw(wrong.id).expect(200);
    expect(withdrawn.body.withdrawnAt).not.toBeNull();
    // A quote for that day may refer to the card, so its prices can still be read.
    expect(withdrawn.body.lines).toEqual(wrong.lines);
    expect(
      await t.prisma.auditLog.count({
        where: { entityId: wrong.id, action: 'rate_card.withdrawn', actorId: billing.userId },
      }),
    ).toBe(1);

    const right = await create(card(customer.id, { validFrom: day(5), fuelSurchargeBps: 1250 }));
    const price = await priceCheck(customer.id, { shipDate: day(5) }).expect(200);
    expect(price.body).toMatchObject({ rateCardId: right.id, fuelCents: 125 });
    const active = await billing.get(
      `/api/billing/rate-cards?customerId=${customer.id}&activeOn=${day(5)}`,
    );
    expect(active.body.items.map((item: RateCardDetail) => item.id)).toEqual([right.id]);

    expect((await withdraw(wrong.id).expect(409)).body.error.code).toBe('rate_card_withdrawn');
    await billing.post(`/api/billing/rate-cards/${wrong.id}/end`, { validTo: day(6) }).expect(409);
  });

  it('does not take back a card that has started', async () => {
    const customer = await t.createCustomer();
    const { id } = await create(card(customer.id));
    const res = await billing.post(`/api/billing/rate-cards/${id}/withdraw`).expect(409);
    expect(res.body.error.code).toBe('rate_card_started');
  });

  it('ends a card, and only ever earlier', async () => {
    const customer = await t.createCustomer();
    const { id } = await create(card(customer.id));
    const end = (validTo: string) => billing.post(`/api/billing/rate-cards/${id}/end`, { validTo });

    await end(day(-1)).expect(422);
    expect((await end(day(10)).expect(200)).body.validTo).toBe(day(10));
    expect((await end(day(3)).expect(200)).body.validTo).toBe(day(3));
    expect((await end(day(4)).expect(409)).body.error.code).toBe('rate_card_ended');
    await create(card(customer.id, { validFrom: day(4) }));
  });

  it('explains input that cannot be right', async () => {
    const customer = await t.createCustomer();
    const [line] = card(customer.id).lines;
    const send = (body: object) => billing.post('/api/billing/rate-cards', body).expect(422);

    const twice = await send(card(customer.id, { lines: [line!, line!] }));
    expect(twice.body.error.details).toEqual([
      { path: 'lines.1', message: 'Two prices for standard, zone 5, up to 10 lb' },
    ]);
    const backwards = await send(card(customer.id, { validTo: day(-1) }));
    expect(backwards.body.error.details[0].path).toBe('validTo');
    const past = await send(card(customer.id, { validFrom: day(-1) }));
    expect(past.body.error.details[0].path).toBe('validFrom');
    const nobody = '7d9f7c1e-0000-4000-8000-000000000000';
    const unknown = await send(card(nobody));
    expect(unknown.body.error.details[0].path).toBe('customerId');
    const priced = await priceCheck(nobody).expect(422);
    expect(priced.body.error.details[0].path).toBe('customerId');
    const { customerId: _customer, ...withoutCustomer } = card(customer.id);
    await send(withoutCustomer);
    const { currency: _currency, ...withoutCurrency } = card(customer.id);
    await send(withoutCurrency);
    await billing.get('/api/billing/rate-cards/not-an-id').expect(404);
  });
});

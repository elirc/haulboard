import type { ApiScope, CreatedApiKey, Page, ShipmentV1 } from '@haulboard/contracts';
import { createTestApp, type TestApp, type TestClient } from '../support/app';
import { bookedShipment, shipmentBody } from '../support/shipments';

const URL = '/public/v1/shipments';

describe('public API v1, shipments', () => {
  let t: TestApp;
  let customerId: string;
  let client: TestClient;
  let key: string;

  beforeAll(async () => {
    t = await createTestApp();
    customerId = (await t.createCustomer()).id;
    client = await t.as('customer', customerId);
    key = await newKey(client);
  });
  afterAll(() => t.close());

  const newKey = async (by: TestClient, scopes: ApiScope[] = ['read']) => {
    const res = await by.post('/api/api-keys', { name: 'Test', scopes }).expect(201);
    return (res.body as CreatedApiKey).key;
  };
  const get = (url: string, withKey = key) =>
    t.anonymous().get(url).set('Authorization', `Bearer ${withKey}`);
  const create = async (by: TestClient, customerRef: string) =>
    (await by.post('/api/shipments', shipmentBody({ customerRef })).expect(201)).body;

  /**
   * Customers have built on these answers. When this test fails, read the rules in
   * docs/public-api.md before you change it.
   */
  it('has exactly the fields that v1 promises', async () => {
    const { id, reference } = await bookedShipment(t, customerId);
    const time = expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
    const origin = {
      name: 'Fernwood Kitchenware',
      line1: '12 Mill Road',
      line2: null,
      city: 'Chicago',
      region: 'IL',
      postalCode: '60607',
      country: 'US',
      phone: null,
    };
    const destination = {
      ...origin,
      name: 'Quillon Books',
      city: 'Denver',
      region: 'CO',
      postalCode: '80202',
    };
    const summary = {
      id,
      reference,
      customerRef: null,
      status: 'booked',
      statusSince: time,
      serviceLevel: 'standard',
      origin,
      destination,
      promisedAt: null,
      estimatedAt: null,
      deliveredAt: null,
      createdAt: time,
    };

    const listed = await get(`${URL}?q=${reference}`).expect(200);
    expect(listed.body).toEqual({ items: [summary], nextCursor: null });

    const detail = await get(`${URL}/${id}`).expect(200);
    expect(detail.body).toEqual({
      ...summary,
      bookedAt: time,
      price: { amountCents: 2500, currency: 'USD' },
      legs: [
        {
          carrier: { id: 'pronghorn', name: expect.any(String) },
          service: 'GROUND',
          trackingNumber: null,
          status: 'booked',
        },
      ],
      parcels: [
        {
          id: expect.any(String),
          weightGrams: 1200,
          lengthMm: 300,
          widthMm: 200,
          heightMm: 100,
          description: null,
        },
      ],
      history: [{ status: 'booked', occurredAt: time, reason: null }],
    });
  });

  it('has no price and no legs before the booking', async () => {
    const { id } = await create(client, 'PO-NEW');
    const { body } = await get(`${URL}/${id}`).expect(200);
    expect(body).toMatchObject({
      customerRef: 'PO-NEW',
      status: 'created',
      bookedAt: null,
      price: null,
      legs: [],
      history: [{ status: 'created' }],
    });
  });

  it('shows only the shipments of the account that the key belongs to', async () => {
    const neighbour = await t.as('customer', (await t.createCustomer()).id);
    const theirKey = await newKey(neighbour);
    const mine = await create(client, 'PO-MINE');
    const theirs = await create(neighbour, 'PO-THEIRS');

    const idsFor = async (withKey: string) =>
      ((await get(URL, withKey).expect(200)).body as Page<ShipmentV1>).items.map(({ id }) => id);
    expect(await idsFor(theirKey)).toEqual([theirs.id]);
    expect(await idsFor(key)).toContain(mine.id);
    expect(await idsFor(key)).not.toContain(theirs.id);
    await get(`${URL}/${mine.id}`, theirKey).expect(404);
    await get(`${URL}/${theirs.id}`).expect(404);
    await get(`${URL}/not-an-id`).expect(404);
  });

  it('goes through every page once', async () => {
    const account = await t.as('customer', (await t.createCustomer()).id);
    const accountKey = await newKey(account);
    const created: string[] = [];
    for (const ref of ['A', 'B', 'C']) created.push((await create(account, ref)).id);

    const first = await get(`${URL}?limit=2`, accountKey).expect(200);
    const second = await get(`${URL}?limit=2&cursor=${first.body.nextCursor}`, accountKey);
    const seen = [...first.body.items, ...second.body.items].map(({ id }: ShipmentV1) => id);
    expect(seen).toEqual(created.reverse());
    expect(second.body.nextCursor).toBeNull();
  });

  it('refuses a filter that it does not know, instead of ignoring it', async () => {
    const res = await get(`${URL}?state=delivered`).expect(422);
    expect(res.body.error.details[0].message).toContain('state');
    await get(`${URL}?customerId=${customerId}`).expect(422);
    await get(`${URL}?status=lost`).expect(422);
  });

  describe('access', () => {
    it('needs a key that is known', async () => {
      const unknown = `hbk_live_${'A'.repeat(43)}`;
      for (const header of [undefined, 'Bearer', 'Bearer nonsense', `Bearer ${unknown}`, key]) {
        const call = t.anonymous().get(URL);
        if (header) call.set('Authorization', header);
        const res = await call.expect(401);
        expect(res.headers['www-authenticate']).toBe('Bearer');
        expect(res.body.error.code).toBe('unauthorized');
      }
    });

    it('keeps keys and sessions apart', async () => {
      await client.get(URL).expect(401);
      await get('/api/shipments').expect(401);
      await get('/api/api-keys').expect(401);
    });

    it('needs the scope of the route', async () => {
      const writeOnly = await newKey(client, ['write']);
      const res = await get(URL, writeOnly).expect(403);
      expect(res.body.error.message).toContain('"read"');
      const both = await newKey(client, ['write', 'read', 'read']);
      await get(URL, both).expect(200);
    });
  });

  it('allows each key 120 requests a minute, and says how many are left', async () => {
    const [busy, other] = [await newKey(client), await newKey(client)];
    const url = `${URL}?limit=1`;
    const first = await get(url, busy).expect(200);
    expect(first.headers).toMatchObject({
      'ratelimit-limit': '120',
      'ratelimit-remaining': '119',
      'ratelimit-reset': '60',
    });
    for (let i = 0; i < 119; i++) await get(url, busy).expect(200);

    const refused = await get(url, busy).expect(429);
    expect(refused.body.error.code).toBe('rate_limited');
    expect(refused.headers['ratelimit-remaining']).toBe('0');
    expect(refused.headers['retry-after']).toBe(refused.headers['ratelimit-reset']);
    expect(Number(refused.headers['retry-after'])).toBeGreaterThan(0);
    await get(url, other).expect(200);
  });
});

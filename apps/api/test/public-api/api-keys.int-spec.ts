import type { ApiKeyView, CreatedApiKey, Page } from '@haulboard/contracts';
import { createTestApp, type TestApp, type TestClient } from '../support/app';

describe('API keys', () => {
  let t: TestApp;
  let ours: { id: string };
  let client: TestClient;
  let neighbour: TestClient;
  let admin: TestClient;

  beforeAll(async () => {
    t = await createTestApp();
    ours = await t.createCustomer();
    client = await t.as('customer', ours.id);
    neighbour = await t.as('customer', (await t.createCustomer()).id);
    admin = await t.as('admin');
  });
  afterAll(() => t.close());

  const create = async (by: TestClient, name = 'Shop') => {
    const res = await by.post('/api/api-keys', { name, scopes: ['read'] }).expect(201);
    return res.body as CreatedApiKey;
  };
  const list = async (by: TestClient, query = '') =>
    ((await by.get(`/api/api-keys${query}`).expect(200)).body as Page<ApiKeyView>).items;
  const use = (key: string) =>
    t.anonymous().get('/public/v1/shipments').set('Authorization', `Bearer ${key}`);

  it('are shown whole when they are created, and by their end in the list', async () => {
    const { key, ...view } = await create(client, 'Warehouse system');
    expect(key).toMatch(/^hbk_live_[\w-]{43}$/);
    expect(view).toEqual({
      id: expect.any(String),
      customerId: ours.id,
      name: 'Warehouse system',
      lastFour: key.slice(-4),
      scopes: ['read'],
      createdBy: { id: client.userId, name: 'customer' },
      createdAt: expect.any(String),
      lastUsedAt: null,
      revokedAt: null,
    });

    const res = await client.get('/api/api-keys').expect(200);
    expect(res.body.items).toContainEqual(view);
    expect(res.text).not.toContain(key);
  });

  it('say when they were last used', async () => {
    const { id, key } = await create(client);
    await use(key).expect(200);
    const row = (await list(client)).find((item) => item.id === id);
    expect(Date.now() - Date.parse(row!.lastUsedAt!)).toBeLessThan(60_000);
  });

  it('belong to one customer', async () => {
    const { id, key } = await create(client);
    expect(await list(neighbour)).toEqual([]);
    expect(await list(neighbour, `?customerId=${ours.id}`)).toEqual([]);
    await neighbour.post(`/api/api-keys/${id}/revoke`).expect(404);
    await use(key).expect(200);
  });

  // On purpose, see "An API key belongs to the account" in docs/decisions-log.md.
  // Sessions end when a user is disabled, keys do not.
  it('outlive the person who created them', async () => {
    const leaver = await t.as('customer', ours.id);
    const { id, key } = await create(leaver);
    await admin.post(`/api/users/${leaver.userId}/disable`).expect(200);
    await leaver.get('/api/api-keys').expect(401);

    await use(key).expect(200);
    const row = (await list(client)).find((item) => item.id === id);
    expect(row!.createdBy.id).toBe(leaver.userId);
  });

  it('can still read when the account is suspended', async () => {
    const { id } = await t.createCustomer();
    const { key } = await create(await t.as('customer', id));
    await admin.post(`/api/customers/${id}/suspend`, { reason: 'Unpaid' }).expect(200);
    await use(key).expect(200);
  });

  it('stop working with the next request after they are revoked', async () => {
    const { id, key } = await create(client);
    await use(key).expect(200);
    const first = await client.post(`/api/api-keys/${id}/revoke`).expect(200);
    await use(key).expect(401);

    const second = await client.post(`/api/api-keys/${id}/revoke`).expect(200);
    expect(second.body.revokedAt).toBe(first.body.revokedAt);
    const rows = await t.prisma.auditLog.findMany({
      where: { entityType: 'api_key', entityId: id },
      orderBy: { id: 'asc' },
    });
    const common = { actorId: client.userId, customerId: ours.id };
    const details = { name: 'Shop', scopes: ['read'] };
    expect(rows).toMatchObject([
      { ...common, action: 'api_key.created', details },
      { ...common, action: 'api_key.revoked', details },
    ]);
    expect(JSON.stringify(rows.map((row) => row.details))).not.toContain(key);
  });

  it('can be revoked by an admin, but only the customer creates them', async () => {
    const { id, key } = await create(client);
    expect((await list(admin, `?customerId=${ours.id}`)).map((item) => item.id)).toContain(id);
    await admin.post(`/api/api-keys/${id}/revoke`).expect(200);
    await use(key).expect(401);

    await admin.post('/api/api-keys', { name: 'Shop', scopes: ['read'] }).expect(403);
    const dispatcher = await t.as('dispatcher');
    await dispatcher.get('/api/api-keys').expect(403);
    await dispatcher.post(`/api/api-keys/${id}/revoke`).expect(403);
  });

  it('are limited to ten for an account, also when they are created at once', async () => {
    const account = await t.as('customer', (await t.createCustomer()).id);
    const body = { name: 'Shop', scopes: ['read'] };
    const answers = await Promise.all(
      Array.from({ length: 12 }, () => account.post('/api/api-keys', body)),
    );
    const refused = answers.filter((res) => res.status !== 201);
    expect(refused.map((res) => [res.status, res.body.error.code])).toEqual([
      [409, 'too_many_keys'],
      [409, 'too_many_keys'],
    ]);

    const [oldest] = await list(account);
    await account.post(`/api/api-keys/${oldest!.id}/revoke`).expect(200);
    await account.post('/api/api-keys', body).expect(201);
  });

  it('need a name and a scope that exists', async () => {
    const send = (body: object) => client.post('/api/api-keys', body).expect(422);
    await send({ name: ' ', scopes: ['read'] });
    await send({ name: 'Shop', scopes: [] });
    await send({ name: 'Shop', scopes: ['admin'] });
  });
});

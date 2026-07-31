import type { OrderSummary } from '@haulboard/contracts';
import { createTestApp, type TestApp, type TestClient } from '../support/app';
import { address } from '../support/shipments';
import {
  createBin,
  createSku,
  createWarehouse,
  expectMovementsToMatchLevels,
  putInStock,
} from './fixtures';

describe('orders', () => {
  let t: TestApp;
  let staff: TestClient;
  let customer: { id: string };
  let customerUser: TestClient;
  let stranger: { id: string };
  let strangerUser: TestClient;
  let warehouseId: string;

  beforeAll(async () => {
    t = await createTestApp();
    staff = await t.as('warehouse');
    customer = await t.createCustomer();
    customerUser = await t.as('customer', customer.id);
    stranger = await t.createCustomer();
    strangerUser = await t.as('customer', stranger.id);
    warehouseId = (await createWarehouse(t)).id;
  });
  afterAll(() => t.close());

  type Line = { skuId: string; quantity: number };
  const orderBody = (...lines: Line[]) => ({ warehouseId, shipTo: address('Ada Reader'), lines });
  const place = async (...lines: Line[]): Promise<string> =>
    (await customerUser.post('/api/orders', orderBody(...lines)).expect(201)).body.id;
  const allocate = (id: string) => staff.post(`/api/orders/${id}/allocate`);

  /** A new item with these quantities, each in a storage bin of its own. */
  async function stocked(...quantities: number[]) {
    const { id: skuId } = await createSku(t, customer.id);
    const binIds: string[] = [];
    for (const quantity of quantities) {
      const { id: binId } = await createBin(t, warehouseId);
      await putInStock(t, { skuId, binId, quantity });
      binIds.push(binId);
    }
    return { skuId, binIds };
  }
  async function reservedOf(skuId: string): Promise<number> {
    const levels = await t.prisma.stockLevel.findMany({ where: { skuId } });
    return levels.reduce((sum, level) => sum + level.reserved, 0);
  }

  it('reserves stock for an order and says where to pick it', async () => {
    const { skuId, binIds } = await stocked(4, 9);
    const created = await customerUser
      .post('/api/orders', { ...orderBody({ skuId, quantity: 11 }), customerRef: 'WEB-1' })
      .expect(201);
    expect(created.body).toMatchObject({
      reference: expect.stringMatching(/^ORD-\d{7}$/),
      status: 'new',
      customer: { id: customer.id },
      customerRef: 'WEB-1',
      serviceLevel: 'standard',
      shipTo: address('Ada Reader'),
      lines: [{ sku: { id: skuId }, quantity: 11 }],
    });
    expect(await reservedOf(skuId)).toBe(0);

    const { body } = await allocate(created.body.id).expect(200);
    expect(body).toMatchObject({ status: 'allocated', allocatedAt: expect.any(String) });
    expect(body.picks).toHaveLength(2);
    expect(body.picks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          bin: expect.objectContaining({ id: binIds[1] }),
          quantity: 9,
          status: 'open',
        }),
        expect.objectContaining({ bin: expect.objectContaining({ id: binIds[0] }), quantity: 2 }),
      ]),
    );
    expect(await reservedOf(skuId)).toBe(11);
    const movements = await t.prisma.stockMovement.findMany({ where: { skuId, kind: 'reserve' } });
    expect(movements.map(({ causeType, causeId }) => [causeType, causeId])).toEqual([
      ['order', created.body.id],
      ['order', created.body.id],
    ]);
  });

  it('allocates the whole order or nothing, and names what is short', async () => {
    const plenty = await stocked(10);
    const short = await stocked(2, 1);
    const id = await place(
      { skuId: plenty.skuId, quantity: 5 },
      { skuId: short.skuId, quantity: 4 },
    );
    const { body } = await allocate(id).expect(409);
    expect(body.error).toMatchObject({
      code: 'insufficient_stock',
      details: [{ skuId: short.skuId, requested: 4, available: 3 }],
    });
    expect(await reservedOf(plenty.skuId)).toBe(0);
    expect((await staff.get(`/api/orders/${id}`).expect(200)).body).toMatchObject({
      status: 'new',
      picks: [],
    });

    // The same order works as soon as there is enough.
    await putInStock(t, { skuId: short.skuId, binId: short.binIds[0]!, quantity: 1 });
    await allocate(id).expect(200);
  });

  it('leaves goods on the dock and in other warehouses alone', async () => {
    const { skuId } = await stocked();
    const dock = await createBin(t, warehouseId, 'dock');
    const elsewhere = await createBin(t, (await createWarehouse(t)).id);
    await putInStock(
      t,
      { skuId, binId: dock.id, quantity: 5 },
      { skuId, binId: elsewhere.id, quantity: 5 },
    );
    const { body } = await allocate(await place({ skuId, quantity: 1 })).expect(409);
    expect(body.error.details).toEqual([{ skuId, requested: 1, available: 0 }]);
  });

  it('never gives the same units to two orders', async () => {
    const one = await stocked(10, 8);
    const two = await stocked(7, 11);
    // Half of the orders name the items the other way round, to provoke a deadlock.
    const ids = await Promise.all(
      Array.from({ length: 10 }, (_, index) => {
        const lines = [
          { skuId: one.skuId, quantity: 3 },
          { skuId: two.skuId, quantity: 3 },
        ];
        return place(...(index % 2 ? lines : lines.reverse()));
      }),
    );
    const answers = await Promise.all(ids.map((id) => allocate(id)));
    const refused = answers.filter(({ status }) => status !== 200);
    expect(answers.length - refused.length).toBe(6);
    expect(refused.map(({ body }) => body.error.code)).toEqual(Array(4).fill('insufficient_stock'));
    for (const { skuId } of [one, two]) {
      expect(await reservedOf(skuId)).toBe(18);
      const tasks = await t.prisma.pickTask.aggregate({
        where: { skuId },
        _sum: { quantity: true },
      });
      expect(tasks._sum.quantity).toBe(18);
      await expectMovementsToMatchLevels(t, skuId);
    }
  });

  it('allocates an order once, however often it is asked', async () => {
    const { skuId } = await stocked(50);
    const id = await place({ skuId, quantity: 5 });
    const answers = await Promise.all([allocate(id), allocate(id), allocate(id)]);
    expect(answers.map(({ status }) => status)).toEqual([200, 200, 200]);
    await allocate(id).expect(200);
    expect(await reservedOf(skuId)).toBe(5);
    expect(await t.prisma.pickTask.count({ where: { orderId: id } })).toBe(1);
  });

  it('reserves nothing for an account that was suspended after it ordered', async () => {
    const { id: customerId } = await t.createCustomer();
    const { id: skuId } = await createSku(t, customerId);
    const { id: binId } = await createBin(t, warehouseId);
    await putInStock(t, { skuId, binId, quantity: 5 });
    const body = { ...orderBody({ skuId, quantity: 5 }), customerId };
    const { id } = (await staff.post('/api/orders', body).expect(201)).body;

    const admin = await t.as('admin');
    await admin.post(`/api/customers/${customerId}/suspend`, { reason: 'Unpaid' }).expect(200);
    const refused = await allocate(id).expect(409);
    expect(refused.body.error.code).toBe('customer_not_active');
    expect(await reservedOf(skuId)).toBe(0);

    await admin.post(`/api/customers/${customerId}/reactivate`).expect(200);
    await allocate(id).expect(200);
    expect(await reservedOf(skuId)).toBe(5);
  });

  it('keeps the orders of two customers apart', async () => {
    const { skuId } = await stocked(5);
    const id = await place({ skuId, quantity: 1 });
    await strangerUser.get(`/api/orders/${id}`).expect(404);
    const list = await strangerUser.get(`/api/orders?customerId=${customer.id}`).expect(200);
    expect(list.body.items).toEqual([]);
    const own = await customerUser.get('/api/orders?limit=100').expect(200);
    expect(own.body.items.map((order: OrderSummary) => order.id)).toContain(id);

    const body = { ...orderBody({ skuId, quantity: 1 }), customerId: customer.id };
    const refused = await strangerUser.post('/api/orders', body).expect(422);
    expect(refused.body.error.details).toEqual({ skuIds: [skuId] });
  });

  it('shows customers no bins, and leaves allocating to staff', async () => {
    const { skuId } = await stocked(5);
    const id = await place({ skuId, quantity: 1 });
    await customerUser.post(`/api/orders/${id}/allocate`).expect(403);
    await allocate(id).expect(200);
    const { body } = await customerUser.get(`/api/orders/${id}`).expect(200);
    expect(body.status).toBe('allocated');
    expect(body).not.toHaveProperty('picks');
  });

  it('finds orders by status and by either reference', async () => {
    const { skuId } = await stocked(5);
    const id = await place({ skuId, quantity: 1 });
    const { reference } = (await staff.get(`/api/orders/${id}`).expect(200)).body;
    const url = `/api/orders?warehouseId=${warehouseId}&q=${reference.toLowerCase()}`;
    const found = await staff.get(`${url}&status=new`).expect(200);
    expect(found.body.items.map((order: OrderSummary) => order.id)).toEqual([id]);
    expect((await staff.get(`${url}&status=picked`).expect(200)).body.items).toEqual([]);
  });
});

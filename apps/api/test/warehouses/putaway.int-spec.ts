import type { PutawayItem } from '@haulboard/contracts';
import { createTestApp, type TestApp, type TestClient } from '../support/app';
import {
  createBin,
  createSku,
  createWarehouse,
  expectMovementsToMatchLevels,
  onHandIn,
  putInStock,
} from './fixtures';

describe('putaway', () => {
  let t: TestApp;
  let staff: TestClient;
  let customer: { id: string };

  beforeAll(async () => {
    t = await createTestApp();
    staff = await t.as('warehouse');
    customer = await t.createCustomer();
  });
  afterAll(() => t.close());

  async function setUp() {
    const warehouse = await createWarehouse(t);
    const url = `/api/warehouses/${warehouse.id}/putaway`;
    const dock = await createBin(t, warehouse.id, 'dock');
    const list = async (query = ''): Promise<{ items: PutawayItem[]; total: number }> =>
      (await staff.get(`${url}${query}`).expect(200)).body;
    return { warehouse, url, dock, list };
  }
  const newSku = async () => (await createSku(t, customer.id)).id;

  it('suggests the bin that has the item, and of several the one with the fewest', async () => {
    const { warehouse, dock, list } = await setUp();
    const skuId = await newSku();
    const [full, light] = [await createBin(t, warehouse.id), await createBin(t, warehouse.id)];
    await createBin(t, warehouse.id);
    await putInStock(
      t,
      { skuId, binId: dock.id, quantity: 12 },
      { skuId, binId: full.id, quantity: 90 },
      { skuId, binId: light.id, quantity: 5 },
    );
    expect(await list()).toEqual({
      total: 1,
      items: [
        expect.objectContaining({
          sku: expect.objectContaining({ id: skuId }),
          customer: expect.objectContaining({ id: customer.id }),
          bin: expect.objectContaining({ id: dock.id }),
          onHand: 12,
          available: 12,
          suggestion: {
            bin: expect.objectContaining({ id: light.id, kind: 'storage' }),
            reason: 'same_sku',
          },
        }),
      ],
    });
  });

  it('gives each new item an empty bin of its own, as long as there are any', async () => {
    const { warehouse, dock, list } = await setUp();
    const taken = await createBin(t, warehouse.id);
    const empty = [await createBin(t, warehouse.id), await createBin(t, warehouse.id)];
    await createBin(t, warehouse.id, 'packing');
    await putInStock(t, { skuId: await newSku(), binId: taken.id, quantity: 1 });
    for (let n = 0; n < 3; n++) {
      await putInStock(t, { skuId: await newSku(), binId: dock.id, quantity: 1 });
    }

    const { items } = await list();
    const suggested = items.map(({ suggestion }) => suggestion?.bin.id);
    expect(suggested.slice(0, 2).sort()).toEqual(empty.map(({ id }) => id).sort());
    expect(items[0]!.suggestion!.reason).toBe('empty');
    expect(items[2]!.suggestion).toBeNull();
  });

  it('moves goods to the shelf, and the list gets shorter', async () => {
    const { warehouse, url, dock, list } = await setUp();
    const shelf = await createBin(t, warehouse.id);
    const [skuId, other] = [await newSku(), await newSku()];
    await putInStock(
      t,
      { skuId, binId: dock.id, quantity: 10 },
      { skuId: other, binId: dock.id, quantity: 1 },
    );
    expect(await list('?limit=1')).toMatchObject({ total: 2, items: [{}] });

    const input = { skuId, fromBinId: dock.id, toBinId: shelf.id };
    await staff.post(url, { ...input, quantity: 4, expectedOnHand: 10 }).expect(204);
    expect(await onHandIn(t, skuId, dock.id)).toBe(6);
    await staff.post(url, { ...input, quantity: 6, expectedOnHand: 6 }).expect(204);
    expect(await onHandIn(t, skuId, shelf.id)).toBe(10);
    expect((await list()).items.map(({ sku }) => sku.id)).toEqual([other]);

    const { code } = await t.prisma.sku.findUniqueOrThrow({ where: { id: other } });
    expect((await list(`?q=${code}`)).total).toBe(1);
    expect((await list('?q=nothing-like-it')).total).toBe(0);
    await expectMovementsToMatchLevels(t, skuId);
  });

  it('moves the goods once when the form is sent twice at once', async () => {
    const { warehouse, url, dock } = await setUp();
    const shelf = await createBin(t, warehouse.id);
    const skuId = await newSku();
    await putInStock(t, { skuId, binId: dock.id, quantity: 50 });
    const input = { skuId, fromBinId: dock.id, toBinId: shelf.id, quantity: 20 };
    const answers = await Promise.all([
      staff.post(url, { ...input, expectedOnHand: 50 }),
      staff.post(url, { ...input, expectedOnHand: 50 }),
    ]);
    expect(answers.map(({ status }) => status).sort()).toEqual([204, 409]);
    const refused = answers.find(({ status }) => status === 409);
    expect(refused?.body.error).toMatchObject({ code: 'stock_changed', details: { onHand: 30 } });
    expect(await onHandIn(t, skuId, shelf.id)).toBe(20);
  });

  it('goes only from a dock bin to a storage bin of the same warehouse', async () => {
    const { warehouse, url, dock } = await setUp();
    const shelf = await createBin(t, warehouse.id);
    const packing = await createBin(t, warehouse.id, 'packing');
    const elsewhere = await createBin(t, (await createWarehouse(t)).id);
    const skuId = await newSku();
    await putInStock(
      t,
      { skuId, binId: dock.id, quantity: 5 },
      { skuId, binId: shelf.id, quantity: 5 },
    );
    const send = (fromBinId: string, toBinId: string, quantity = 1) =>
      staff.post(url, { skuId, fromBinId, toBinId, quantity, expectedOnHand: 5 });

    for (const toBinId of [packing.id, elsewhere.id, dock.id]) {
      await send(dock.id, toBinId).expect(422);
    }
    await send(shelf.id, shelf.id).expect(422);
    const tooMany = await send(dock.id, shelf.id, 6).expect(409);
    expect(tooMany.body.error.code).toBe('insufficient_stock');
    expect(await onHandIn(t, skuId, dock.id)).toBe(5);
  });
});

import type { ReceiptLine, ReceiptSummary } from '@haulboard/contracts';
import { createTestApp, type TestApp, type TestClient } from '../support/app';
import {
  createBin,
  createSku,
  createWarehouse,
  expectMovementsToMatchLevels,
  onHandIn,
  uniqueCode,
} from './fixtures';

describe('receiving', () => {
  let t: TestApp;
  let staff: TestClient;
  let customer: { id: string };
  let customerUser: TestClient;
  let stranger: { id: string };
  let strangerUser: TestClient;

  beforeAll(async () => {
    t = await createTestApp();
    staff = await t.as('warehouse');
    customer = await t.createCustomer();
    customerUser = await t.as('customer', customer.id);
    stranger = await t.createCustomer();
    strangerUser = await t.as('customer', stranger.id);
  });
  afterAll(() => t.close());

  /** An announced receipt with one line per quantity, in a warehouse of its own. */
  async function announce(...quantities: number[]) {
    const warehouse = await createWarehouse(t);
    const dock = await createBin(t, warehouse.id, 'dock');
    const skus = await Promise.all(quantities.map(() => createSku(t, customer.id)));
    const skuIds = skus.map((sku) => sku.id);
    const { body } = await customerUser
      .post('/api/receipts', {
        warehouseId: warehouse.id,
        lines: quantities.map((expectedQuantity, index) => ({
          skuId: skuIds[index],
          expectedQuantity,
        })),
      })
      .expect(201);
    return { id: body.id as string, warehouse, dock, skuIds, url: `/api/receipts/${body.id}` };
  }

  type Announced = Awaited<ReturnType<typeof announce>>;
  const arrive = ({ url, dock }: Announced) =>
    staff.post(`${url}/arrive`, { dockBinId: dock.id }).expect(200);
  const lineOf = (lines: ReceiptLine[], skuId: string) => lines.find(({ sku }) => sku.id === skuId);
  /** Reads the receipt first, as a screen does. */
  async function count({ url, skuIds }: Announced, ...counts: number[]) {
    const { body } = await staff.get(url).expect(200);
    const lines = counts.map((countedQuantity, index) => ({
      skuId: skuIds[index],
      countedQuantity,
      previousCount: lineOf(body.lines, skuIds[index]!)?.countedQuantity ?? null,
    }));
    return staff.post(`${url}/counts`, { lines }).expect(200);
  }

  const completedEvents = (id: string) =>
    t.prisma.outboxEvent.findMany({ where: { type: 'receipt.completed', aggregateId: id } });

  describe('receipts', () => {
    it('follows goods from the announcement to the dock', async () => {
      const receipt = await announce(10, 5);
      const [full, short] = receipt.skuIds as [string, string];

      const announced = await customerUser.get(receipt.url).expect(200);
      expect(announced.body).toMatchObject({
        reference: expect.stringMatching(/^RCV-\d{8}$/),
        customer: { id: customer.id },
        warehouse: { id: receipt.warehouse.id },
        status: 'expected',
        arrivedAt: null,
      });

      const arrived = await arrive(receipt);
      expect(arrived.body).toMatchObject({
        status: 'arrived',
        arrivedAt: expect.any(String),
        dockBin: { id: receipt.dock.id },
      });
      const counted = await count(receipt, 10, 3);
      expect(counted.body.status).toBe('counting');
      expect(lineOf(counted.body.lines, short)).toMatchObject({
        expectedQuantity: 5,
        countedQuantity: 3,
        difference: -2,
      });
      expect(await onHandIn(t, full, receipt.dock.id)).toBe(0);

      const completed = await staff.post(`${receipt.url}/complete`).expect(200);
      expect(completed.body).toMatchObject({
        status: 'completed',
        completedAt: expect.any(String),
      });
      expect(await onHandIn(t, full, receipt.dock.id)).toBe(10);
      expect(await onHandIn(t, short, receipt.dock.id)).toBe(3);

      const [movement] = await t.prisma.stockMovement.findMany({ where: { skuId: short } });
      expect(movement).toMatchObject({
        kind: 'receive',
        onHandChange: 3,
        causeType: 'receipt',
        causeId: receipt.id,
        actorId: staff.userId,
      });
      const [event] = await completedEvents(receipt.id);
      expect(event).toMatchObject({
        customerId: customer.id,
        payload: {
          receiptId: receipt.id,
          reference: completed.body.reference,
          warehouseId: receipt.warehouse.id,
          discrepancies: 1,
        },
      });
    });

    it('puts the goods into stock once, however often it is completed', async () => {
      const receipt = await announce(8);
      await arrive(receipt);
      await count(receipt, 8);
      const complete = () => staff.post(`${receipt.url}/complete`);
      const answers = await Promise.all([complete(), complete(), complete(), complete()]);
      expect(answers.map(({ status }) => status)).toEqual([200, 200, 200, 200]);
      await complete().expect(200);

      const skuId = receipt.skuIds[0]!;
      expect(await onHandIn(t, skuId, receipt.dock.id)).toBe(8);
      expect(await completedEvents(receipt.id)).toHaveLength(1);
      await expectMovementsToMatchLevels(t, skuId);
    });

    it('wants a count for every item, and takes zero for one that did not come', async () => {
      const receipt = await announce(4, 6);
      const [came, missing] = receipt.skuIds as [string, string];
      await arrive(receipt);
      await count(receipt, 4);

      const early = await staff.post(`${receipt.url}/complete`).expect(409);
      expect(early.body.error).toMatchObject({
        code: 'not_counted',
        details: { skuIds: [missing] },
      });
      expect(await onHandIn(t, came, receipt.dock.id)).toBe(0);

      await count(receipt, 4, 0);
      await staff.post(`${receipt.url}/complete`).expect(200);
      expect(await onHandIn(t, came, receipt.dock.id)).toBe(4);
      expect(await t.prisma.stockLevel.count({ where: { skuId: missing } })).toBe(0);
    });

    it('replaces a count and leaves the other lines alone', async () => {
      const receipt = await announce(10, 20);
      const [first, second] = receipt.skuIds as [string, string];
      await arrive(receipt);
      await count(receipt, 9, 20);
      const { body } = await count(receipt, 10);
      expect(lineOf(body.lines, first)?.countedQuantity).toBe(10);
      expect(lineOf(body.lines, second)?.countedQuantity).toBe(20);
    });

    it('does not let one count replace another that the person has not seen', async () => {
      const receipt = await announce(50);
      const skuId = receipt.skuIds[0]!;
      await arrive(receipt);
      const send = (countedQuantity: number, previousCount: number | null) =>
        staff.post(`${receipt.url}/counts`, { lines: [{ skuId, countedQuantity, previousCount }] });

      // Two people, two pallets, and both screens show no count yet.
      const answers = await Promise.all([send(30, null), send(20, null)]);
      expect(answers.map(({ status }) => status).sort()).toEqual([200, 409]);
      const [accepted, refused] = answers[0].status === 200 ? answers : answers.reverse();
      const stored = lineOf(accepted!.body.lines, skuId)!.countedQuantity!;
      expect(refused!.body.error).toMatchObject({
        code: 'count_changed',
        details: [{ skuId, countedQuantity: stored }],
      });

      const { body } = await send(50, stored).expect(200);
      expect(lineOf(body.lines, skuId)?.difference).toBe(0);
      // The same form once more, after a lost answer.
      await send(50, stored).expect(200);
    });

    it('knows a repeat from a second pallet with the same number', async () => {
      const receipt = await announce(60);
      const lines = [{ skuId: receipt.skuIds[0], countedQuantity: 30, previousCount: null }];
      await arrive(receipt);
      await staff.post(`${receipt.url}/counts`, { lines }).expect(200);
      await staff.post(`${receipt.url}/counts`, { lines }).expect(200);

      const colleague = await t.as('warehouse');
      const { body } = await colleague.post(`${receipt.url}/counts`, { lines }).expect(409);
      expect(body.error.code).toBe('count_changed');
    });

    it('adds a line for an item that nobody announced', async () => {
      const receipt = await announce(1);
      const { id: skuId } = await createSku(t, customer.id);
      await arrive(receipt);
      await count(receipt, 1);
      const { body } = await staff
        .post(`${receipt.url}/counts`, {
          lines: [{ skuId, countedQuantity: 7, previousCount: null }],
        })
        .expect(200);
      expect(lineOf(body.lines, skuId)).toMatchObject({
        expectedQuantity: 0,
        countedQuantity: 7,
        difference: 7,
      });
      await staff.post(`${receipt.url}/complete`).expect(200);
      expect(await onHandIn(t, skuId, receipt.dock.id)).toBe(7);
      const [event] = await completedEvents(receipt.id);
      expect(event?.payload).toMatchObject({ discrepancies: 1 });
    });

    it('goes in order: arrive, count, complete, and then no more changes', async () => {
      const receipt = await announce(2);
      const lines = [{ skuId: receipt.skuIds[0], countedQuantity: 2, previousCount: null }];
      const tooEarly = await staff.post(`${receipt.url}/counts`, { lines }).expect(409);
      expect(tooEarly.body.error.code).toBe('not_arrived');
      await staff.post(`${receipt.url}/complete`).expect(409);

      await arrive(receipt);
      await count(receipt, 2);
      await staff.post(`${receipt.url}/complete`).expect(200);
      const tooLate = await staff.post(`${receipt.url}/counts`, { lines }).expect(409);
      expect(tooLate.body.error.code).toBe('receipt_completed');
      await staff.post(`${receipt.url}/arrive`, { dockBinId: receipt.dock.id }).expect(409);
    });

    it('takes a dock bin of its own warehouse, which can still be corrected', async () => {
      const receipt = await announce(3);
      const shelf = await createBin(t, receipt.warehouse.id, 'storage');
      const elsewhere = await createBin(t, (await createWarehouse(t)).id, 'dock');
      for (const { id } of [shelf, elsewhere]) {
        await staff.post(`${receipt.url}/arrive`, { dockBinId: id }).expect(422);
      }
      const first = await arrive(receipt);
      await count(receipt, 3);

      const otherDock = await createBin(t, receipt.warehouse.id, 'dock');
      const { body } = await staff
        .post(`${receipt.url}/arrive`, { dockBinId: otherDock.id })
        .expect(200);
      expect(body).toMatchObject({
        status: 'counting',
        arrivedAt: first.body.arrivedAt,
        dockBin: { id: otherDock.id },
      });
      await staff.post(`${receipt.url}/complete`).expect(200);
      expect(await onHandIn(t, receipt.skuIds[0]!, otherDock.id)).toBe(3);
    });

    it('lists receipts by status, warehouse and reference', async () => {
      const { warehouse, skuIds } = await announce(1);
      const input = {
        warehouseId: warehouse.id,
        lines: [{ skuId: skuIds[0], expectedQuantity: 1 }],
      };
      const customerRef = uniqueCode('PO');
      const { body: second } = await customerUser
        .post('/api/receipts', { ...input, customerRef, expectedOn: '2026-07-20' })
        .expect(201);
      expect(second.expectedOn).toBe('2026-07-20');

      const url = `/api/receipts?warehouseId=${warehouse.id}`;
      const page = await staff.get(`${url}&limit=1`).expect(200);
      expect(page.body.items).toEqual([expect.objectContaining({ id: second.id, customerRef })]);
      const rest = await staff.get(`${url}&limit=1&cursor=${page.body.nextCursor}`).expect(200);
      expect(rest.body.items).toHaveLength(1);
      expect(rest.body.nextCursor).toBeNull();

      for (const q of [second.reference, customerRef.toLowerCase()]) {
        const found = await staff.get(`/api/receipts?q=${q}`).expect(200);
        expect(found.body.items.map((item: ReceiptSummary) => item.id)).toEqual([second.id]);
      }
      const arrived = await staff.get(`${url}&status=arrived`).expect(200);
      expect(arrived.body.items).toEqual([]);
    });
  });

  describe('two customers', () => {
    it('hides the receipts of one from the other', async () => {
      const receipt = await announce(1);
      await strangerUser.get(receipt.url).expect(404);
      const list = await strangerUser.get(`/api/receipts?customerId=${customer.id}`).expect(200);
      expect(list.body.items).toEqual([]);
      const own = await customerUser.get('/api/receipts?limit=100').expect(200);
      expect(own.body.items.map((item: ReceiptSummary) => item.id)).toContain(receipt.id);
    });

    it('does not let a customer name the account or the items of another one', async () => {
      const { warehouse, skuIds } = await announce(1);
      const body = {
        customerId: customer.id,
        warehouseId: warehouse.id,
        lines: [{ skuId: skuIds[0], expectedQuantity: 1 }],
      };
      const refused = await strangerUser.post('/api/receipts', body).expect(422);
      expect(refused.body.error.details).toEqual({ skuIds });

      const { id: skuId } = await createSku(t, stranger.id);
      const created = await strangerUser
        .post('/api/receipts', { ...body, lines: [{ skuId, expectedQuantity: 1 }] })
        .expect(201);
      expect(created.body.customer.id).toBe(stranger.id);
    });

    it('does not count the item of one customer into the receipt of the other', async () => {
      const receipt = await announce(1);
      const { id: skuId } = await createSku(t, stranger.id);
      await arrive(receipt);
      await staff
        .post(`${receipt.url}/counts`, {
          lines: [{ skuId, countedQuantity: 1, previousCount: null }],
        })
        .expect(422);
      await expect(
        t.prisma.inboundReceiptLine.create({
          data: { receiptId: receipt.id, skuId, customerId: customer.id, expectedQuantity: 1 },
        }),
      ).rejects.toMatchObject({ code: 'P2003' });
    });

    it('shows customers the result, but no bins and no half counts', async () => {
      const receipt = await announce(2);
      await customerUser.post(`${receipt.url}/arrive`, { dockBinId: receipt.dock.id }).expect(403);
      await arrive(receipt);
      await count(receipt, 1);
      const extra = { skuId: (await createSku(t, customer.id)).id, countedQuantity: 3 };
      await staff
        .post(`${receipt.url}/counts`, { lines: [{ ...extra, previousCount: null }] })
        .expect(200);

      const during = await customerUser.get(receipt.url).expect(200);
      expect(during.body.status).toBe('counting');
      expect(during.body.lines).toEqual([
        expect.objectContaining({ expectedQuantity: 2, countedQuantity: null, difference: null }),
      ]);
      expect(during.body).not.toHaveProperty('dockBin');
      await customerUser.post(`${receipt.url}/complete`).expect(403);

      await staff.post(`${receipt.url}/complete`).expect(200);
      const after = await customerUser.get(receipt.url).expect(200);
      expect(after.body.lines).toHaveLength(2);
      expect(lineOf(after.body.lines, receipt.skuIds[0]!)?.difference).toBe(-1);
      expect(after.body).not.toHaveProperty('dockBin');
      await customerUser.get(`/api/warehouses/${receipt.warehouse.id}/putaway`).expect(403);
    });

    it('makes staff name an account that is active, and a warehouse that exists', async () => {
      const { warehouse, skuIds } = await announce(1);
      const lines = [{ skuId: skuIds[0], expectedQuantity: 1 }];
      const input = { warehouseId: warehouse.id, lines };
      await staff.post('/api/receipts', input).expect(403);
      await staff.post('/api/receipts', { ...input, customerId: customer.id }).expect(201);
      await customerUser.post('/api/receipts', { ...input, warehouseId: customer.id }).expect(404);

      const suspended = await t.createCustomer();
      await t.prisma.customer.update({
        where: { id: suspended.id },
        data: { status: 'suspended' },
      });
      await staff.post('/api/receipts', { ...input, customerId: suspended.id }).expect(409);
    });
  });
});

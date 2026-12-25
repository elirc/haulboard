import type { Bin, Sku, StockMovementView } from '@haulboard/contracts';
import { StockService } from '../../src/modules/warehouses/stock.service';
import { systemContext } from '../../src/platform/auth/auth-context';
import { PrismaService } from '../../src/platform/prisma/prisma.service';
import { createTestApp, type TestApp, type TestClient } from '../support/app';
import {
  createBin,
  createSku,
  createWarehouse,
  expectMovementsToMatchLevels,
  putInStock,
  uniqueCode,
  warehouseInput,
} from './fixtures';

const caller = systemContext('test');

describe('warehouses over HTTP', () => {
  let t: TestApp;
  let admin: TestClient;
  let warehouseUser: TestClient;
  let dispatcher: TestClient;
  let customer: { id: string };
  let customerUser: TestClient;
  let stranger: { id: string };
  let strangerUser: TestClient;

  beforeAll(async () => {
    t = await createTestApp();
    admin = await t.as('admin');
    warehouseUser = await t.as('warehouse');
    dispatcher = await t.as('dispatcher');
    customer = await t.createCustomer();
    customerUser = await t.as('customer', customer.id);
    stranger = await t.createCustomer();
    strangerUser = await t.as('customer', stranger.id);
  });
  afterAll(() => t.close());

  describe('warehouses and bins', () => {
    it('lets an admin add a warehouse that customers can find', async () => {
      const input = warehouseInput();
      const { body } = await admin.post('/api/warehouses', input).expect(201);
      expect(body).toMatchObject(input);

      const list = await customerUser.get('/api/warehouses').expect(200);
      expect(list.body.items).toContainEqual(body);
      await customerUser.get(`/api/warehouses/${body.id}`).expect(200, body);
    });

    it('refuses other roles, codes in use and unknown time zones', async () => {
      const input = warehouseInput();
      await dispatcher.post('/api/warehouses', input).expect(403);
      await admin.post('/api/warehouses', { ...input, timeZone: 'Mars/Base' }).expect(422);
      await admin.post('/api/warehouses', input).expect(201);
      const again = await admin
        .post('/api/warehouses', { ...input, code: input.code.toLowerCase() })
        .expect(409);
      expect(again.body.error.code).toBe('code_taken');
    });

    it('keeps bin codes unique inside a warehouse', async () => {
      const [one, two] = [await createWarehouse(t), await createWarehouse(t)];
      const bin = { code: 'A-01', zone: 'A', kind: 'storage' };
      await warehouseUser.post(`/api/warehouses/${one.id}/bins`, bin).expect(201);
      await warehouseUser.post(`/api/warehouses/${one.id}/bins`, bin).expect(409);
      await warehouseUser.post(`/api/warehouses/${two.id}/bins`, bin).expect(201);
      await warehouseUser.post(`/api/warehouses/${customer.id}/bins`, bin).expect(404);
    });

    it('lists bins by kind, page by page, and not to customers', async () => {
      const { id } = await createWarehouse(t);
      await createBin(t, id, 'dock');
      const storage = [await createBin(t, id), await createBin(t, id), await createBin(t, id)];

      const url = `/api/warehouses/${id}/bins?kind=storage&limit=2`;
      const first = await warehouseUser.get(url).expect(200);
      expect(first.body.items).toHaveLength(2);
      const second = await warehouseUser.get(`${url}&cursor=${first.body.nextCursor}`).expect(200);
      expect(second.body.nextCursor).toBeNull();
      const ids = [...first.body.items, ...second.body.items].map((bin: Bin) => bin.id);
      expect(ids.sort()).toEqual(storage.map((bin) => bin.id).sort());

      await customerUser.get(url).expect(403);
    });

    it('finds a bin by the code on the shelf', async () => {
      const { id } = await createWarehouse(t);
      const elsewhere = await createWarehouse(t);
      for (const code of ['A-01', 'A-011']) {
        const bin = { code, zone: 'A', kind: 'storage' };
        await warehouseUser.post(`/api/warehouses/${id}/bins`, bin).expect(201);
        await warehouseUser.post(`/api/warehouses/${elsewhere.id}/bins`, bin).expect(201);
      }
      const { body } = await warehouseUser.get(`/api/warehouses/${id}/bins?code=a-01`).expect(200);
      expect(body.items).toEqual([expect.objectContaining({ warehouseId: id, code: 'A-01' })]);
    });
  });

  describe('SKUs', () => {
    it('keeps the SKUs of two customers apart', async () => {
      const code = uniqueCode('MUG');
      const mine = await customerUser.post('/api/skus', { code, name: 'Mug' }).expect(201);
      const theirs = await strangerUser.post('/api/skus', { code, name: 'Mug' }).expect(201);
      expect(mine.body.customerId).toBe(customer.id);
      expect(theirs.body.customerId).toBe(stranger.id);

      const list = await customerUser.get(`/api/skus?customerId=${stranger.id}`).expect(200);
      const owners = new Set(list.body.items.map((sku: Sku) => sku.customerId));
      expect([...owners]).toEqual([customer.id]);

      await customerUser.get(`/api/skus/${theirs.body.id}`).expect(404);
      await customerUser.get(`/api/skus/${theirs.body.id}/stock`).expect(404);
      await customerUser.get('/api/skus/not-an-id').expect(404);
      await dispatcher.get(`/api/skus/${theirs.body.id}`).expect(200, theirs.body);
    });

    it('does not let a customer write to another account', async () => {
      const input = { customerId: stranger.id, code: uniqueCode('CUP'), name: 'Cup' };
      const { body } = await customerUser.post('/api/skus', input).expect(201);
      expect(body.customerId).toBe(customer.id);
      const again = await customerUser.post('/api/skus', input).expect(409);
      expect(again.body.error.code).toBe('code_taken');
    });

    it('makes staff name an account that exists', async () => {
      const input = { code: uniqueCode('PAN'), name: 'Pan' };
      await warehouseUser.post('/api/skus', input).expect(403);
      const nobody = '00000000-0000-4000-8000-000000000000';
      await warehouseUser.post('/api/skus', { ...input, customerId: nobody }).expect(404);
      await warehouseUser.post('/api/skus', { ...input, customerId: customer.id }).expect(201);
    });

    it('keeps the search on every page', async () => {
      const word = uniqueCode('KETTLE');
      for (const n of [1, 2, 3]) {
        await customerUser.post('/api/skus', { code: `${word}-${n}`, name: 'Kettle' }).expect(201);
        await customerUser
          .post('/api/skus', { code: uniqueCode('OTHER'), name: 'Other' })
          .expect(201);
      }
      const url = `/api/skus?q=${word.toLowerCase()}&limit=2`;
      const first = await customerUser.get(url).expect(200);
      const second = await customerUser.get(`${url}&cursor=${first.body.nextCursor}`).expect(200);
      const codes = [...first.body.items, ...second.body.items].map((sku: Sku) => sku.code);
      expect(codes).toEqual([`${word}-3`, `${word}-2`, `${word}-1`]);
      expect(second.body.nextCursor).toBeNull();
    });

    it('takes an underscore in the search literally', async () => {
      const word = uniqueCode('MUG');
      for (const code of [`${word}_1`, `${word}X1`]) {
        await customerUser.post('/api/skus', { code, name: 'Mug' }).expect(201);
      }
      const { body } = await customerUser.get(`/api/skus?q=${word}_1`).expect(200);
      expect(body.items.map((sku: Sku) => sku.code)).toEqual([`${word}_1`]);
    });

    it('finds an item by its whole code, in any case', async () => {
      const word = uniqueCode('PAN');
      for (const code of [`${word}_1`, `${word}X1`, `${word}_12`]) {
        await customerUser.post('/api/skus', { code, name: 'Pan' }).expect(201);
      }
      const url = `/api/skus?customerId=${customer.id}&code=${word.toLowerCase()}_1`;
      const { body } = await warehouseUser.get(url).expect(200);
      expect(body.items.map((sku: Sku) => sku.code)).toEqual([`${word}_1`]);
    });
  });

  describe('stock', () => {
    async function stockedSku(onHand: number, reserved = 0) {
      const sku = await createSku(t, customer.id);
      const warehouse = await createWarehouse(t);
      const bin = await createBin(t, warehouse.id);
      const lines = (quantity: number) => ({
        caller,
        lines: [{ skuId: sku.id, binId: bin.id, quantity }],
      });
      const prisma = t.app.get(PrismaService);
      const stock = t.app.get(StockService);
      await prisma.transaction((tx) => stock.receive(tx, lines(onHand)));
      if (reserved > 0) await prisma.transaction((tx) => stock.reserve(tx, lines(reserved)));
      return { sku, warehouse, bin };
    }

    it('shows staff the bins and customers the totals', async () => {
      const { sku, warehouse, bin } = await stockedSku(10, 4);
      const totals = { onHand: 10, reserved: 4, available: 6 };

      const forStaff = await warehouseUser.get(`/api/skus/${sku.id}/stock`).expect(200);
      expect(forStaff.body).toMatchObject({
        ...totals,
        sku: { id: sku.id },
        warehouses: [{ ...totals, warehouse: { id: warehouse.id }, bins: [{ ...totals }] }],
      });
      expect(forStaff.body.warehouses[0].bins[0].bin.id).toBe(bin.id);

      const forCustomer = await customerUser.get(`/api/skus/${sku.id}/stock`).expect(200);
      expect(forCustomer.body).toMatchObject({ ...totals, warehouses: [totals] });
      expect(forCustomer.body.warehouses[0]).not.toHaveProperty('bins');
    });

    it('adjusts to what was counted and writes down who and why', async () => {
      const { sku, bin } = await stockedSku(50);
      const input = {
        skuId: sku.id,
        binId: bin.id,
        expectedOnHand: 50,
        countedOnHand: 47,
        reason: 'Three were damaged',
      };
      const { body } = await warehouseUser.post('/api/stock/adjustments', input).expect(200);
      expect(body).toMatchObject({ onHand: 47, reserved: 0, available: 47 });

      const [audit] = await t.prisma.auditLog.findMany({
        where: { entityType: 'sku', entityId: sku.id },
      });
      expect(audit).toMatchObject({
        action: 'stock.adjusted',
        actorId: warehouseUser.userId,
        customerId: customer.id,
        details: { binId: bin.id, from: 50, to: 47, reason: 'Three were damaged' },
      });
      await expectMovementsToMatchLevels(t, sku.id);
    });

    it('applies an adjustment once, even when it is sent twice at once', async () => {
      const { sku, bin } = await stockedSku(50);
      const input = {
        skuId: sku.id,
        binId: bin.id,
        expectedOnHand: 50,
        countedOnHand: 60,
        reason: 'Found a box',
      };
      const answers = await Promise.all([
        warehouseUser.post('/api/stock/adjustments', input),
        warehouseUser.post('/api/stock/adjustments', input),
      ]);
      expect(answers.map((res) => res.status).sort()).toEqual([200, 409]);
      const refused = answers.find((res) => res.status === 409);
      expect(refused?.body.error).toMatchObject({
        code: 'stock_changed',
        details: { onHand: 60 },
      });
      expect(await t.prisma.auditLog.count({ where: { entityId: sku.id } })).toBe(1);
    });

    it('does not adjust below what is reserved', async () => {
      const { sku, bin } = await stockedSku(10, 4);
      const res = await warehouseUser
        .post('/api/stock/adjustments', {
          skuId: sku.id,
          binId: bin.id,
          expectedOnHand: 10,
          countedOnHand: 3,
          reason: 'Seven are missing',
        })
        .expect(409);
      expect(res.body.error.code).toBe('stock_reserved');
      await expectMovementsToMatchLevels(t, sku.id);
    });

    it('tells what happened to the stock of one warehouse, newest first', async () => {
      const { sku, warehouse, bin } = await stockedSku(10, 4);
      await stockedSku(1);
      const input = {
        skuId: sku.id,
        binId: bin.id,
        expectedOnHand: 10,
        countedOnHand: 9,
        reason: 'One was damaged',
      };
      await warehouseUser.post('/api/stock/adjustments', input).expect(200);

      const url = `/api/warehouses/${warehouse.id}/movements`;
      const { body } = await dispatcher.get(url).expect(200);
      expect(
        body.items.map((movement: StockMovementView) => [
          movement.kind,
          movement.onHandChange,
          movement.reservedChange,
          movement.reason,
        ]),
      ).toEqual([
        ['adjust', -1, 0, 'One was damaged'],
        ['reserve', 0, 4, null],
        ['receive', 10, 0, null],
      ]);
      expect(body.items[0]).toMatchObject({
        sku: { id: sku.id },
        bin: { id: bin.id },
        cause: null,
      });

      const second = await createSku(t, customer.id);
      await putInStock(t, { skuId: second.id, binId: bin.id, quantity: 5 });
      const one = await dispatcher.get(`${url}?skuId=${second.id}`).expect(200);
      expect(one.body.items).toEqual([expect.objectContaining({ kind: 'receive' })]);
      const latest = await dispatcher.get(`${url}?limit=2`).expect(200);
      expect(latest.body.items).toHaveLength(2);

      await customerUser.get(url).expect(403);
      await dispatcher.get(`/api/warehouses/${customer.id}/movements`).expect(404);
    });

    it('is only for warehouse staff', async () => {
      const { sku, bin } = await stockedSku(1);
      const input = {
        skuId: sku.id,
        binId: bin.id,
        expectedOnHand: 1,
        countedOnHand: 100,
        reason: 'I would like more',
      };
      await customerUser.post('/api/stock/adjustments', input).expect(403);
      await dispatcher.post('/api/stock/adjustments', input).expect(403);
    });
  });
});

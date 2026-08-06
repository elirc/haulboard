import type { PickTask } from '@haulboard/contracts';
import { createTestApp, type TestApp, type TestClient } from '../support/app';
import { address } from '../support/shipments';
import {
  createBin,
  createSku,
  createWarehouse,
  expectMovementsToMatchLevels,
  putInStock,
} from './fixtures';

describe('picking', () => {
  let t: TestApp;
  let picker: TestClient;
  let colleague: TestClient;
  let customer: { id: string };

  beforeAll(async () => {
    t = await createTestApp();
    picker = await t.as('warehouse');
    colleague = await t.as('warehouse');
    customer = await t.createCustomer();
  });
  afterAll(() => t.close());

  /** An allocated order with one line and one bin per quantity, in a new warehouse. */
  async function allocatedOrder(...quantities: number[]) {
    const { id: warehouseId } = await createWarehouse(t);
    const packing = await createBin(t, warehouseId, 'packing');
    const lines: { skuId: string; quantity: number }[] = [];
    const bins: { id: string; code: string }[] = [];
    for (const quantity of quantities) {
      const { id: skuId } = await createSku(t, customer.id);
      const bin = await createBin(t, warehouseId);
      await putInStock(t, { skuId, binId: bin.id, quantity: 10 });
      lines.push({ skuId, quantity });
      bins.push(bin);
    }
    const { body } = await picker
      .post('/api/orders', {
        customerId: customer.id,
        warehouseId,
        shipTo: address('Ada Reader'),
        lines,
      })
      .expect(201);
    await picker.post(`/api/orders/${body.id}/allocate`).expect(200);
    return { orderId: body.id as string, warehouseId, packing, lines, bins };
  }

  const next = async (who: TestClient, warehouseId: string): Promise<PickTask | null> =>
    (await who.post(`/api/warehouses/${warehouseId}/picks/next`).expect(200)).body.task;
  const confirm = (who: TestClient, task: PickTask, pickedQuantity: number, bin: { id: string }) =>
    who.post(`/api/picks/${task.id}/confirm`, { pickedQuantity, packingBinId: bin.id });
  const orderOf = async (orderId: string) =>
    (await picker.get(`/api/orders/${orderId}`).expect(200)).body;
  const levelOf = async (skuId: string, binId: string) =>
    t.prisma.stockLevel.findUnique({ where: { skuId_binId: { skuId, binId } } });

  it('leads through an order in walking order, until nothing is left', async () => {
    const { orderId, warehouseId, packing, lines, bins } = await allocatedOrder(4, 1, 7);
    const walked: string[] = [];
    for (let stop = 0; stop < 3; stop++) {
      const task = (await next(picker, warehouseId))!;
      expect(task).toMatchObject({ order: { id: orderId }, status: 'claimed' });
      expect((await orderOf(orderId)).status).toBe('picking');
      walked.push(task.bin.code);
      const { body } = await confirm(picker, task, task.quantity, packing).expect(200);
      expect(body).toMatchObject({ status: 'done', packingBin: { id: packing.id } });
    }
    expect(walked).toEqual(bins.map(({ code }) => code).sort());
    expect(await next(picker, warehouseId)).toBeNull();
    expect(await orderOf(orderId)).toMatchObject({
      status: 'picked',
      pickedAt: expect.any(String),
    });

    for (const [index, { skuId, quantity }] of lines.entries()) {
      // Still promised to the order, in the bin where packing finds them.
      expect(await levelOf(skuId, packing.id)).toMatchObject({
        onHand: quantity,
        reserved: quantity,
      });
      expect(await levelOf(skuId, bins[index]!.id)).toMatchObject({
        onHand: 10 - quantity,
        reserved: 0,
      });
      const causes = await t.prisma.stockMovement.findMany({
        where: { skuId, kind: { not: 'receive' } },
        distinct: ['causeId'],
      });
      expect(causes.map(({ causeId }) => causeId)).toEqual([orderId]);
      await expectMovementsToMatchLevels(t, skuId);
    }
  });

  it('gives a picker the same task until it is done, and a colleague the next one', async () => {
    const { warehouseId, packing } = await allocatedOrder(2, 2);
    const first = (await next(picker, warehouseId))!;
    expect((await next(picker, warehouseId))!.id).toBe(first.id);
    const second = (await next(colleague, warehouseId))!;
    expect(second.id).not.toBe(first.id);
    await confirm(picker, first, 2, packing).expect(200);
    expect(await next(picker, warehouseId)).toBeNull();
  });

  it('lets go of what was not on the shelf, so that it can be counted', async () => {
    const { orderId, warehouseId, packing, lines, bins } = await allocatedOrder(8);
    const [{ skuId }] = lines as [(typeof lines)[0]];
    const binId = bins[0]!.id;
    const task = (await next(picker, warehouseId))!;
    await confirm(picker, task, 5, packing).expect(200);

    expect(await orderOf(orderId)).toMatchObject({
      status: 'picked',
      lines: [{ quantity: 8, pickedQuantity: 5 }],
      picks: [{ quantity: 8, pickedQuantity: 5, status: 'done' }],
    });
    expect(await levelOf(skuId, binId)).toMatchObject({ onHand: 5, reserved: 0 });
    await picker
      .post('/api/stock/adjustments', {
        skuId,
        binId,
        expectedOnHand: 5,
        countedOnHand: 0,
        reason: 'The shelf is empty',
      })
      .expect(200);
    await expectMovementsToMatchLevels(t, skuId);
  });

  it('takes zero without a packing bin', async () => {
    const { orderId, warehouseId, lines, bins } = await allocatedOrder(3);
    const task = (await next(picker, warehouseId))!;
    const url = `/api/picks/${task.id}/confirm`;
    await picker.post(url, { pickedQuantity: 1 }).expect(422);
    const { body } = await picker.post(url, { pickedQuantity: 0 }).expect(200);
    expect(body).toMatchObject({ status: 'done', pickedQuantity: 0, packingBin: null });
    expect(await levelOf(lines[0]!.skuId, bins[0]!.id)).toMatchObject({ onHand: 10, reserved: 0 });
    expect((await orderOf(orderId)).status).toBe('picked');
  });

  it('moves the goods once when a task is confirmed again', async () => {
    const { warehouseId, packing, lines } = await allocatedOrder(6);
    const task = (await next(picker, warehouseId))!;
    await confirm(picker, task, 6, packing).expect(200);
    await confirm(picker, task, 6, packing).expect(200);
    expect((await levelOf(lines[0]!.skuId, packing.id))?.onHand).toBe(6);
  });

  it('says so when a second confirmation is not the same', async () => {
    const { warehouseId, packing, lines } = await allocatedOrder(6);
    const otherBin = await createBin(t, warehouseId, 'packing');
    const task = (await next(picker, warehouseId))!;
    await confirm(picker, task, 5, packing).expect(200);

    const refused = await confirm(picker, task, 6, packing).expect(409);
    expect(refused.body.error).toMatchObject({
      code: 'already_picked',
      details: { pickedQuantity: 5, packingBin: { id: packing.id } },
    });
    await confirm(picker, task, 5, otherBin).expect(409);
    expect((await levelOf(lines[0]!.skuId, packing.id))?.onHand).toBe(5);
  });

  it('has a constraint against a packing bin without picked units', async () => {
    const { orderId, packing } = await allocatedOrder(1);
    const tasks = { where: { orderId }, data: { packingBinId: packing.id } };
    await expect(t.prisma.pickTask.updateMany(tasks)).rejects.toThrow('pick_tasks_packing_check');
  });

  it('takes a confirmation only from the picker who has the task', async () => {
    const { warehouseId, packing } = await allocatedOrder(2);
    const task = (await next(picker, warehouseId))!;
    const refused = await confirm(colleague, task, 2, packing).expect(409);
    expect(refused.body.error.code).toBe('not_your_task');

    await colleague.post(`/api/picks/${task.id}/put-back`).expect(409);
    await picker.post(`/api/picks/${task.id}/put-back`).expect(204);
    expect((await next(colleague, warehouseId))!.id).toBe(task.id);
    await confirm(picker, task, 2, packing).expect(409);
    await confirm(colleague, task, 2, packing).expect(200);
    await colleague.post(`/api/picks/${task.id}/put-back`).expect(409);
  });

  it('refuses more than was asked, and bins that are not for packing here', async () => {
    const { warehouseId, packing, lines } = await allocatedOrder(2);
    const task = (await next(picker, warehouseId))!;
    await confirm(picker, task, 3, packing).expect(422);
    const elsewhere = await createBin(t, (await createWarehouse(t)).id, 'packing');
    for (const bin of [elsewhere, await createBin(t, warehouseId)]) {
      await confirm(picker, task, 2, bin).expect(422);
    }
    expect(await levelOf(lines[0]!.skuId, packing.id)).toBeNull();
  });

  it('is work for warehouse staff', async () => {
    const { orderId, warehouseId } = await allocatedOrder(1);
    const customerUser = await t.as('customer', customer.id);
    const dispatcher = await t.as('dispatcher');
    await customerUser.post(`/api/warehouses/${warehouseId}/picks/next`).expect(403);
    await dispatcher.post(`/api/warehouses/${warehouseId}/picks/next`).expect(403);
    const { body } = await customerUser.get(`/api/orders/${orderId}`).expect(200);
    expect(body.lines[0].pickedQuantity).toBe(0);
  });
});

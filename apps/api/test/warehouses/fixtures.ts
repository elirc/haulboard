import type { BinKind, CreateOrderRequest } from '@haulboard/contracts';
import { randomUUID } from 'node:crypto';
import { StockService, type StockLine } from '../../src/modules/warehouses/stock.service';
import { systemContext } from '../../src/platform/auth/auth-context';
import { PrismaService } from '../../src/platform/prisma/prisma.service';
import type { TestApp, TestClient } from '../support/app';
import { address } from '../support/shipments';

export const uniqueCode = (prefix: string): string =>
  `${prefix}-${randomUUID().slice(0, 8)}`.toUpperCase();

export const warehouseInput = (code = uniqueCode('WH')) => ({
  code,
  name: `Warehouse ${code}`,
  timeZone: 'America/Chicago',
  address: {
    name: 'Haulboard',
    line1: '1 Dock Road',
    city: 'Chicago',
    region: 'IL',
    postalCode: '60601',
    country: 'US',
  },
});

export async function createWarehouse(t: TestApp): Promise<{ id: string; code: string }> {
  return t.prisma.warehouse.create({ data: warehouseInput() });
}

export async function createBin(
  t: TestApp,
  warehouseId: string,
  kind: BinKind = 'storage',
): Promise<{ id: string; code: string }> {
  return t.prisma.bin.create({ data: { warehouseId, kind, zone: 'A', code: uniqueCode('A') } });
}

export async function createSku(t: TestApp, customerId: string): Promise<{ id: string }> {
  return t.prisma.sku.create({ data: { customerId, code: uniqueCode('SKU'), name: 'Test item' } });
}

/** Stock for tests that start after receiving. */
export async function putInStock(t: TestApp, ...lines: StockLine[]): Promise<void> {
  const caller = systemContext('test');
  await t.app
    .get(PrismaService)
    .transaction((tx) => t.app.get(StockService).receive(tx, { caller, lines }));
}

/**
 * An allocated order in a new warehouse, with one line per quantity. Each item has ten
 * units in a bin of its own.
 */
export async function allocatedOrder(
  t: TestApp,
  staff: TestClient,
  customerId: string,
  quantities: number[],
  overrides: Partial<CreateOrderRequest> = {},
) {
  const { id: warehouseId } = await createWarehouse(t);
  const packing = await createBin(t, warehouseId, 'packing');
  const lines: { skuId: string; quantity: number }[] = [];
  const bins: { id: string; code: string }[] = [];
  for (const quantity of quantities) {
    const { id: skuId } = await createSku(t, customerId);
    const bin = await createBin(t, warehouseId);
    await putInStock(t, { skuId, binId: bin.id, quantity: 10 });
    lines.push({ skuId, quantity });
    bins.push(bin);
  }
  const shipTo = address('Ada Reader');
  const { body } = await staff
    .post('/api/orders', { customerId, warehouseId, shipTo, lines, ...overrides })
    .expect(201);
  await staff.post(`/api/orders/${body.id}/allocate`).expect(200);
  return {
    orderId: body.id as string,
    reference: body.reference as string,
    warehouseId,
    packing,
    lines,
    bins,
  };
}

/** The same order after somebody picked it. `found` is less than it asks for in a short pick. */
export async function pickedOrder(
  t: TestApp,
  staff: TestClient,
  customerId: string,
  quantities: number[],
  { found = quantities, ...overrides }: Partial<CreateOrderRequest> & { found?: number[] } = {},
) {
  const order = await allocatedOrder(t, staff, customerId, quantities, overrides);
  for (const _ of quantities) {
    const next = await staff.post(`/api/warehouses/${order.warehouseId}/picks/next`).expect(200);
    const { id, sku } = next.body.task;
    const index = order.lines.findIndex(({ skuId }) => skuId === sku.id);
    const body = { pickedQuantity: found[index], packingBinId: order.packing.id };
    await staff.post(`/api/picks/${id}/confirm`, body).expect(200);
  }
  return { ...order, skuIds: order.lines.map(({ skuId }) => skuId) };
}

/** A package with these units, by item. */
export const box = (units: Record<string, number>) => ({
  weightGrams: 900,
  lengthMm: 300,
  widthMm: 200,
  heightMm: 150,
  lines: Object.entries(units).map(([skuId, quantity]) => ({ skuId, quantity })),
});

export async function onHandIn(t: TestApp, skuId: string, binId: string): Promise<number> {
  const level = await t.prisma.stockLevel.findUnique({
    where: { skuId_binId: { skuId, binId } },
  });
  return level?.onHand ?? 0;
}

/** The promise that `stock_levels` and `stock_movements` make to each other. */
export async function expectMovementsToMatchLevels(t: TestApp, skuId: string): Promise<void> {
  const levels = await t.prisma.stockLevel.findMany({ where: { skuId } });
  const sums = await t.prisma.stockMovement.groupBy({
    by: ['binId'],
    where: { skuId },
    _sum: { onHandChange: true, reservedChange: true },
  });
  const fromLevels = levels.map(({ binId, onHand, reserved }) => ({ binId, onHand, reserved }));
  const fromMovements = sums.map(({ binId, _sum }) => ({
    binId,
    onHand: _sum.onHandChange,
    reserved: _sum.reservedChange,
  }));
  const byBin = (a: { binId: string }, b: { binId: string }) => a.binId.localeCompare(b.binId);
  expect(fromLevels.sort(byBin)).toEqual(fromMovements.sort(byBin));
}

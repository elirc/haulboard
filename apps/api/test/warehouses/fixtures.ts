import type { BinKind } from '@haulboard/contracts';
import { randomUUID } from 'node:crypto';
import { StockService, type StockLine } from '../../src/modules/warehouses/stock.service';
import { systemContext } from '../../src/platform/auth/auth-context';
import { PrismaService } from '../../src/platform/prisma/prisma.service';
import type { TestApp } from '../support/app';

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

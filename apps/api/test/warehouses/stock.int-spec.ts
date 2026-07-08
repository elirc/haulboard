import {
  StockService,
  type StockLine,
  type StockMove,
} from '../../src/modules/warehouses/stock.service';
import { systemContext } from '../../src/platform/auth/auth-context';
import { PrismaService, type Tx } from '../../src/platform/prisma/prisma.service';
import { createTestApp, type TestApp } from '../support/app';
import { createBin, createSku, createWarehouse, expectMovementsToMatchLevels } from './fixtures';

const caller = systemContext('test');

describe('StockService', () => {
  let t: TestApp;
  let stock: StockService;
  let customerId: string;
  let warehouseId: string;

  beforeAll(async () => {
    t = await createTestApp();
    stock = t.app.get(StockService);
    customerId = (await t.createCustomer()).id;
    warehouseId = (await createWarehouse(t)).id;
  });
  afterAll(() => t.close());

  const inTransaction = <T>(work: (tx: Tx) => Promise<T>) =>
    t.app.get(PrismaService).transaction(work);

  type LineAction = 'receive' | 'reserve' | 'release' | 'ship';
  const run = (action: LineAction, ...lines: StockLine[]) =>
    inTransaction((tx) => stock[action](tx, { caller, lines }));
  const moveLines = (...lines: StockMove[]) =>
    inTransaction((tx) => stock.move(tx, { caller, lines }));
  const move = (skuId: string, fromBinId: string, toBinId: string, quantity: number) =>
    moveLines({ skuId, fromBinId, toBinId, quantity });

  /** A new SKU with this many units in a new bin, and a second, empty bin next to it. */
  async function setUp(onHand: number) {
    const { id: skuId } = await createSku(t, customerId);
    const { id: binId } = await createBin(t, warehouseId);
    const { id: otherBinId } = await createBin(t, warehouseId);
    if (onHand > 0) await run('receive', { skuId, binId, quantity: onHand });
    return { skuId, binId, otherBinId };
  }

  async function levelOf(skuId: string, binId: string) {
    const level = await t.prisma.stockLevel.findUnique({
      where: { skuId_binId: { skuId, binId } },
    });
    return level && { onHand: level.onHand, reserved: level.reserved };
  }

  describe('one at a time', () => {
    it('follows goods from the dock to the customer', async () => {
      const { skuId, binId, otherBinId } = await setUp(10);
      await move(skuId, binId, otherBinId, 8);
      await run('reserve', { skuId, binId: otherBinId, quantity: 5 });
      await run('release', { skuId, binId: otherBinId, quantity: 1 });
      await run('ship', { skuId, binId: otherBinId, quantity: 4 });

      expect(await levelOf(skuId, binId)).toEqual({ onHand: 2, reserved: 0 });
      expect(await levelOf(skuId, otherBinId)).toEqual({ onHand: 4, reserved: 0 });
      await expectMovementsToMatchLevels(t, skuId);
    });

    it('writes who did it and what for', async () => {
      const { skuId, binId } = await setUp(0);
      await inTransaction((tx) =>
        stock.receive(tx, {
          caller,
          cause: { type: 'receipt', id: 'R-1' },
          lines: [{ skuId, binId, quantity: 3 }],
        }),
      );
      expect(await t.prisma.stockMovement.findMany({ where: { skuId } })).toEqual([
        expect.objectContaining({
          kind: 'receive',
          binId,
          customerId,
          onHandChange: 3,
          reservedChange: 0,
          causeType: 'receipt',
          causeId: 'R-1',
          actorType: 'system',
          actorId: 'test',
        }),
      ]);
    });

    it('does nothing when one line is short, and names that line', async () => {
      const plenty = await setUp(10);
      const short = await setUp(2);
      await expect(
        run(
          'reserve',
          { skuId: plenty.skuId, binId: plenty.binId, quantity: 5 },
          { skuId: short.skuId, binId: short.binId, quantity: 3 },
        ),
      ).rejects.toMatchObject({
        status: 409,
        code: 'insufficient_stock',
        details: [{ skuId: short.skuId, binId: short.binId, requested: 3, available: 2 }],
      });
      expect(await levelOf(plenty.skuId, plenty.binId)).toEqual({ onHand: 10, reserved: 0 });
    });

    it('adds up lines that name the same bin', async () => {
      const { skuId, binId } = await setUp(10);
      const line = { skuId, binId, quantity: 6 };
      await expect(run('reserve', line, line)).rejects.toMatchObject({
        code: 'insufficient_stock',
        details: [expect.objectContaining({ requested: 12, available: 10 })],
      });
    });

    it('ships and releases only what is reserved', async () => {
      const { skuId, binId } = await setUp(10);
      await run('reserve', { skuId, binId, quantity: 2 });
      for (const action of ['ship', 'release'] as const) {
        await expect(run(action, { skuId, binId, quantity: 3 })).rejects.toMatchObject({
          code: 'not_reserved',
        });
      }
      expect(await levelOf(skuId, binId)).toEqual({ onHand: 10, reserved: 2 });
    });

    it('leaves reserved stock where it is', async () => {
      const { skuId, binId, otherBinId } = await setUp(10);
      await run('reserve', { skuId, binId, quantity: 7 });
      await expect(move(skuId, binId, otherBinId, 4)).rejects.toMatchObject({
        code: 'insufficient_stock',
      });
      await move(skuId, binId, otherBinId, 3);
      expect(await levelOf(skuId, binId)).toEqual({ onHand: 7, reserved: 7 });
    });

    it('takes the reservation along when picked goods move', async () => {
      const { skuId, binId, otherBinId } = await setUp(10);
      await run('reserve', { skuId, binId, quantity: 7 });
      const pick = { skuId, fromBinId: binId, toBinId: otherBinId, reserved: true };

      await expect(moveLines({ ...pick, quantity: 8 })).rejects.toMatchObject({
        code: 'not_reserved',
        details: [{ skuId, binId, requested: 8, reserved: 7 }],
      });
      await moveLines({ ...pick, quantity: 5 });
      expect(await levelOf(skuId, binId)).toEqual({ onHand: 5, reserved: 2 });
      expect(await levelOf(skuId, otherBinId)).toEqual({ onHand: 5, reserved: 5 });

      await run('ship', { skuId, binId: otherBinId, quantity: 5 });
      expect(await levelOf(skuId, otherBinId)).toEqual({ onHand: 0, reserved: 0 });
      await expectMovementsToMatchLevels(t, skuId);
    });

    it('checks reserved and available units separately in one move', async () => {
      const { skuId, binId, otherBinId } = await setUp(10);
      await run('reserve', { skuId, binId, quantity: 7 });
      const line = { skuId, fromBinId: binId, toBinId: otherBinId };
      const reserved = { ...line, quantity: 7, reserved: true };

      await expect(moveLines(reserved, { ...line, quantity: 4 })).rejects.toMatchObject({
        code: 'insufficient_stock',
        details: [{ skuId, binId, requested: 4, available: 3 }],
      });
      await moveLines(reserved, { ...line, quantity: 3 });
      expect(await levelOf(skuId, binId)).toEqual({ onHand: 0, reserved: 0 });
      expect(await levelOf(skuId, otherBinId)).toEqual({ onHand: 10, reserved: 7 });
    });

    it('does not move stock to another warehouse, or to where it already is', async () => {
      const { skuId, binId } = await setUp(10);
      const elsewhere = await createBin(t, (await createWarehouse(t)).id);
      await expect(move(skuId, binId, elsewhere.id, 1)).rejects.toThrow('inside one warehouse');
      await expect(move(skuId, binId, binId, 1)).rejects.toThrow('two different bins');
    });

    it.each([0, -1, 1.5, Number.NaN])('refuses the quantity %s', async (quantity) => {
      const { skuId, binId } = await setUp(0);
      await expect(run('receive', { skuId, binId, quantity })).rejects.toThrow('whole number');
    });

    it('refuses a SKU that does not exist', async () => {
      const { binId } = await setUp(0);
      const skuId = '00000000-0000-4000-8000-000000000000';
      await expect(run('receive', { skuId, binId, quantity: 1 })).rejects.toMatchObject({
        status: 404,
      });
    });
  });

  describe('at the same time', () => {
    it('makes a second reservation wait, then shows it what is left', async () => {
      const { skuId, binId } = await setUp(10);
      const lines = [{ skuId, binId, quantity: 7 }];

      let commitFirst = () => {};
      const mayCommit = new Promise<void>((resolve) => (commitFirst = resolve));
      let tellPid = (_pid: number) => {};
      const firstPid = new Promise<number>((resolve) => (tellPid = resolve));

      const first = inTransaction(async (tx) => {
        await stock.reserve(tx, { caller, lines });
        const [session] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
        tellPid(session!.pid);
        await mayCommit;
      });
      const pid = await Promise.race([firstPid, first.then(() => 0)]);

      const second = expect(run('reserve', ...lines)).rejects.toMatchObject({
        code: 'insufficient_stock',
        details: [expect.objectContaining({ requested: 7, available: 3 })],
      });
      await untilSomeoneWaitsFor(pid);
      commitFirst();
      await first;
      await second;
      expect(await levelOf(skuId, binId)).toEqual({ onHand: 10, reserved: 7 });
    });

    it('never promises more than there is', async () => {
      const { skuId, binId } = await setUp(10);
      const results = await Promise.allSettled(
        Array.from({ length: 30 }, () => run('reserve', { skuId, binId, quantity: 1 })),
      );
      const refused = results.filter((result) => result.status === 'rejected');
      expect(refused).toHaveLength(20);
      for (const { reason } of refused) {
        expect(reason).toMatchObject({ code: 'insufficient_stock' });
      }
      expect(await levelOf(skuId, binId)).toEqual({ onHand: 10, reserved: 10 });
      await expectMovementsToMatchLevels(t, skuId);
    });

    it('counts every first receipt into an empty bin', async () => {
      const { skuId, binId } = await setUp(0);
      await Promise.all(
        Array.from({ length: 15 }, () => run('receive', { skuId, binId, quantity: 2 })),
      );
      expect(await levelOf(skuId, binId)).toEqual({ onHand: 30, reserved: 0 });
      await expectMovementsToMatchLevels(t, skuId);
    });

    it('does not deadlock when requests name the same bins in opposite order', async () => {
      const { skuId, binId, otherBinId } = await setUp(100);
      await move(skuId, binId, otherBinId, 50);
      const here = { skuId, binId, quantity: 1 };
      const there = { skuId, binId: otherBinId, quantity: 1 };
      await Promise.all(
        Array.from({ length: 10 }, () => [
          move(skuId, binId, otherBinId, 1),
          move(skuId, otherBinId, binId, 1),
          run('reserve', here, there),
          run('reserve', there, here),
        ]).flat(),
      );
      expect(await levelOf(skuId, binId)).toEqual({ onHand: 50, reserved: 20 });
      expect(await levelOf(skuId, otherBinId)).toEqual({ onHand: 50, reserved: 20 });
      await expectMovementsToMatchLevels(t, skuId);
    });

    it('keeps levels and movements equal under a mix of everything', async () => {
      const { skuId, binId, otherBinId } = await setUp(20);
      const line = { skuId, binId, quantity: 3 };
      const results = await Promise.allSettled(
        Array.from({ length: 10 }, () => [
          run('reserve', line),
          run('ship', line),
          run('release', { ...line, quantity: 1 }),
          run('receive', { ...line, binId: otherBinId, quantity: 2 }),
          move(skuId, binId, otherBinId, 2),
          moveLines({ skuId, fromBinId: binId, toBinId: otherBinId, quantity: 1, reserved: true }),
        ]).flat(),
      );
      for (const result of results) {
        if (result.status === 'rejected') {
          expect(['insufficient_stock', 'not_reserved']).toContain(result.reason.code);
        }
      }
      await expectMovementsToMatchLevels(t, skuId);
    });
  });

  describe('the database itself', () => {
    it('refuses stock below zero and more reserved than there is', async () => {
      const { skuId, binId } = await setUp(5);
      const change = (data: { onHand?: number; reserved?: number }) =>
        t.prisma.stockLevel.update({ where: { skuId_binId: { skuId, binId } }, data });
      await expect(change({ onHand: -1 })).rejects.toThrow('stock_levels_');
      await expect(change({ reserved: 6 })).rejects.toThrow('stock_levels_reserved_check');
      await expect(change({ reserved: -1 })).rejects.toThrow('stock_levels_reserved_check');
    });

    it('refuses to change or delete a movement', async () => {
      const { skuId } = await setUp(5);
      await expect(
        t.prisma.stockMovement.updateMany({ where: { skuId }, data: { onHandChange: 50 } }),
      ).rejects.toThrow('append-only');
      await expect(t.prisma.stockMovement.deleteMany({ where: { skuId } })).rejects.toThrow(
        'append-only',
      );
    });

    it('refuses stock under another customer than its SKU', async () => {
      const { skuId, otherBinId } = await setUp(0);
      const stranger = await t.createCustomer();
      await expect(
        t.prisma.stockLevel.create({
          data: { skuId, binId: otherBinId, customerId: stranger.id },
        }),
      ).rejects.toMatchObject({ code: 'P2003' });
    });
  });

  /** Asks PostgreSQL who is blocked, so the test does not depend on a sleep. */
  async function untilSomeoneWaitsFor(pid: number): Promise<void> {
    const deadline = Date.now() + 10_000;
    while (Date.now() < deadline) {
      const waiting = await t.prisma.$queryRaw<unknown[]>`
        SELECT pid FROM pg_stat_activity WHERE ${pid}::int = ANY (pg_blocking_pids(pid))`;
      if (waiting.length > 0) return;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error('Nobody waited for the lock');
  }
});

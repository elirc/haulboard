import type { ConfirmPickInput, PickTask } from '@haulboard/contracts';
import type { Prisma } from '@haulboard/db';
import { Injectable } from '@nestjs/common';
import type { Caller } from '../../platform/auth/auth-context';
import { scopeToTenant } from '../../platform/auth/tenant';
import { ConflictError, InvalidInputError, NotFoundError } from '../../platform/http/errors';
import { PrismaService, type Tx } from '../../platform/prisma/prisma.service';
import { StockService } from './stock.service';
import { WarehousesService } from './warehouses.service';

const binRef = { id: true, code: true, zone: true, kind: true } satisfies Prisma.BinSelect;

const withPlaces = {
  line: {
    select: {
      sku: { select: { id: true, code: true, name: true } },
      order: { select: { id: true, reference: true, warehouseId: true } },
    },
  },
  level: { select: { bin: { select: binRef } } },
  packingBin: { select: binRef },
} satisfies Prisma.PickTaskInclude;

type TaskRow = Prisma.PickTaskGetPayload<{ include: typeof withPlaces }>;

/** Brings the reserved units of an order from the shelves to a packing bin. */
@Injectable()
export class PickingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly warehouses: WarehousesService,
    private readonly stock: StockService,
  ) {}

  /**
   * The next task of the warehouse in walking order, or null. A picker who still has one
   * gets that one again, so asking twice does no harm.
   */
  async claimNext(caller: Caller, warehouseId: string): Promise<PickTask | null> {
    await this.warehouses.get(warehouseId);
    const { pickTask } = this.prisma.client;
    const here = scopeToTenant(caller, { level: { bin: { warehouseId } } });
    const mine = await pickTask.findFirst({
      where: { ...here, status: 'claimed', pickerId: caller.actorId },
      include: withPlaces,
    });
    if (mine) return toTask(mine);

    const next = await pickTask.findFirst({
      where: { ...here, status: 'open' },
      orderBy: [{ level: { bin: { code: 'asc' } } }, { createdAt: 'asc' }],
    });
    if (!next) return null;

    return this.prisma.transaction(async (tx) => {
      await tx.order.updateMany({
        where: { id: next.orderId, status: 'allocated' },
        data: { status: 'picking' },
      });
      const claimed = await tx.pickTask.update({
        where: { id: next.id },
        data: { status: 'claimed', pickerId: caller.actorId, claimedAt: new Date() },
        include: withPlaces,
      });
      return toTask(claimed);
    });
  }

  /** The same confirmation again changes nothing. Another one is refused, not ignored. */
  async confirm(caller: Caller, id: string, input: ConfirmPickInput): Promise<PickTask> {
    const { pickedQuantity, packingBinId } = input;
    return this.prisma.transaction(async (tx) => {
      const task = await this.lockOwn(tx, caller, id);
      if (task.status === 'done') {
        if (isRepeat(task, input)) return toTask(task);
        const { pickedQuantity: picked, packingBin } = task;
        throw new ConflictError(
          `This task is done, with ${picked} picked. That was not changed`,
          'already_picked',
          { pickedQuantity: picked, packingBin },
        );
      }

      const { orderId, skuId, binId, quantity } = task;
      const { warehouseId } = task.line.order;
      if (pickedQuantity > quantity) {
        throw new InvalidInputError(`This task asks for ${quantity} and not more`);
      }
      const request = { caller, cause: { type: 'order', id: orderId } };
      // The move locks both bins. The release comes second, because it needs only the first.
      if (packingBinId && pickedQuantity > 0) {
        const bin = await tx.bin.findFirst({
          where: { id: packingBinId, warehouseId, kind: 'packing' },
        });
        if (!bin) throw new InvalidInputError('Choose a packing bin of this warehouse');
        const move = { skuId, fromBinId: binId, toBinId: packingBinId, quantity: pickedQuantity };
        await this.stock.move(tx, { ...request, lines: [{ ...move, reserved: true }] });
      }
      if (pickedQuantity < quantity) {
        const missing = { skuId, binId, quantity: quantity - pickedQuantity };
        await this.stock.release(tx, { ...request, lines: [missing] });
      }

      const now = new Date();
      const done = await tx.pickTask.update({
        where: { id },
        data: {
          status: 'done',
          doneAt: now,
          pickedQuantity,
          packingBinId: pickedQuantity > 0 ? packingBinId : null,
        },
        include: withPlaces,
      });
      const left = await tx.pickTask.count({ where: { orderId, status: { not: 'done' } } });
      if (left === 0) {
        const found = await tx.pickTask.count({ where: { orderId, pickedQuantity: { gt: 0 } } });
        await tx.order.update({
          where: { id: orderId },
          // Without a single unit there is nothing to pack, and nothing is reserved any more.
          data:
            found > 0
              ? { status: 'picked', pickedAt: now }
              : { status: 'cancelled', cancelledAt: now },
        });
      }
      return toTask(done);
    });
  }

  /** For somebody who stops before the task is done. */
  async putBack(caller: Caller, id: string): Promise<void> {
    await this.prisma.transaction(async (tx) => {
      const { status } = await this.lockOwn(tx, caller, id);
      if (status === 'done') throw new ConflictError('This task is done', 'already_picked');
      await tx.pickTask.update({
        where: { id },
        data: { status: 'open', pickerId: null, claimedAt: null },
      });
    });
  }

  /** Locks the order too, so that of its last two tasks one sees that it is the last. */
  private async lockOwn(tx: Tx, caller: Caller, id: string): Promise<TaskRow> {
    await tx.$queryRaw`
      SELECT 1 FROM orders o
      JOIN pick_tasks p ON p.order_id = o.id
      WHERE p.id = ${id}::uuid
      FOR NO KEY UPDATE`;
    const task = await tx.pickTask.findFirst({
      where: scopeToTenant(caller, { id }),
      include: withPlaces,
    });
    if (!task) throw new NotFoundError('Pick task');
    if (task.pickerId !== caller.actorId) {
      throw new ConflictError('You do not have this task. Ask for your next one', 'not_your_task');
    }
    return task;
  }
}

function isRepeat(task: TaskRow, { pickedQuantity, packingBinId }: ConfirmPickInput): boolean {
  if (task.pickedQuantity !== pickedQuantity) return false;
  return pickedQuantity === 0 || task.packingBinId === packingBinId;
}

function toTask({ line, level, packingBin, ...row }: TaskRow): PickTask {
  const { id, reference } = line.order;
  return {
    id: row.id,
    order: { id, reference },
    sku: line.sku,
    bin: level.bin,
    quantity: row.quantity,
    status: row.status,
    pickedQuantity: row.pickedQuantity,
    packingBin,
  };
}

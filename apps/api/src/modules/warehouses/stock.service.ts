import type { AdjustedStock, AdjustStockInput } from '@haulboard/contracts';
import { Prisma, type StockMovementKind } from '@haulboard/db';
import { Injectable } from '@nestjs/common';
import { AuditService } from '../../platform/audit/audit.service';
import type { Caller } from '../../platform/auth/auth-context';
import { ConflictError, InvalidInputError, NotFoundError } from '../../platform/http/errors';
import type { Tx } from '../../platform/prisma/prisma.service';

export interface StockLine {
  skuId: string;
  binId: string;
  /** Whole units, above zero. */
  quantity: number;
}

export interface StockMove {
  skuId: string;
  fromBinId: string;
  toBinId: string;
  quantity: number;
  /** Move reserved units, which stay reserved. Without it, only available units move. */
  reserved?: boolean;
  /**
   * What the person saw in the first bin. Refused when it holds something else by now,
   * so a form that is sent twice moves the goods once.
   */
  expectedOnHand?: number;
}

/** A storage bin that has free units of an item. */
export interface AvailableStock {
  skuId: string;
  binId: string;
  binCode: string;
  available: number;
}

export interface StockRequest<L> {
  /** Written to every movement. Not used for access checks, see StockService. */
  caller: Caller;
  /**
   * What the movement is for: `{ type: 'order', id: order.id }`. Give the same cause
   * from `reserve` to `ship`, then the movements tell who holds a reservation.
   */
  cause?: { type: string; id: string };
  lines: L[];
}

/** What one unit does to a stock level. */
const EFFECTS = {
  receive: { onHand: 1, reserved: 0 },
  reserve: { onHand: 0, reserved: 1 },
  release: { onHand: 0, reserved: -1 },
  ship: { onHand: -1, reserved: -1 },
} as const;

interface Position {
  skuId: string;
  binId: string;
}

interface Change extends Position {
  onHand: number;
  reserved: number;
}

interface LockedLevel extends Position {
  id: string;
  customerId: string;
  warehouseId: string;
  onHand: number;
  reserved: number;
}

type LockedLevels = Map<string, LockedLevel>;

/**
 * The only code that writes `stock_levels` and `stock_movements`.
 *
 * - **All or nothing.** If one line cannot be done, the call throws and names every
 *   line that failed. Let the error roll your transaction back.
 * - **One call per transaction, with all its lines.** A call locks its rows in a fixed
 *   order, so transactions queue up and never deadlock. A second call in the same
 *   transaction breaks that order, unless it only touches rows that you hold already,
 *   as `reserve` does after `lockAvailable`. If you also lock a row of your own (an
 *   order, a receipt), lock it before you call.
 * - **Not idempotent.** Receiving twice adds twice. Change the status of your own row
 *   in the same transaction, and check it under its lock.
 * - **No tenant check.** Pass SKU ids that you have read through `scopeToTenant`.
 */
@Injectable()
export class StockService {
  constructor(private readonly audit: AuditService) {}

  /** Goods arrive in a bin. They count as available at once. */
  async receive(tx: Tx, request: StockRequest<StockLine>): Promise<void> {
    await this.apply(tx, 'receive', request);
  }

  /**
   * Where these items can be reserved in a warehouse. It locks what it returns, so the
   * numbers are still true when you choose from them and call `reserve`. Only storage
   * bins count: goods on the dock are about to move.
   */
  async lockAvailable(tx: Tx, warehouseId: string, skuIds: string[]): Promise<AvailableStock[]> {
    return tx.$queryRaw<AvailableStock[]>`
      SELECT l.sku_id AS "skuId", l.bin_id AS "binId", b.code AS "binCode",
             l.on_hand - l.reserved AS available
      FROM stock_levels l
      JOIN bins b ON b.id = l.bin_id
      WHERE l.sku_id IN (${Prisma.join(skuIds.map((id) => Prisma.sql`${id}::uuid`))})
        AND b.warehouse_id = ${warehouseId}::uuid
        AND b.kind = 'storage'
        AND l.on_hand > l.reserved
      ORDER BY l.sku_id, l.bin_id
      FOR NO KEY UPDATE OF l`;
  }

  /** Promises available stock to someone. It stays where it is. */
  async reserve(tx: Tx, request: StockRequest<StockLine>): Promise<void> {
    await this.apply(tx, 'reserve', request);
  }

  /** Takes a promise back. The opposite of `reserve`. */
  async release(tx: Tx, request: StockRequest<StockLine>): Promise<void> {
    await this.apply(tx, 'release', request);
  }

  /** Reserved goods leave the building. Reserve first: unreserved stock cannot be shipped. */
  async ship(tx: Tx, request: StockRequest<StockLine>): Promise<void> {
    await this.apply(tx, 'ship', request);
  }

  /**
   * Moves stock to another bin of the same warehouse. A line with `reserved` takes the
   * reservation along, as picking does. A level only knows how many units are reserved,
   * not for whom, so only the holder may do that, and has to remember the new bin.
   */
  async move(tx: Tx, request: StockRequest<StockMove>): Promise<void> {
    const { lines } = request;
    lines.forEach(assertQuantity);
    if (lines.length === 0) return;

    const from = (line: StockMove) => ({ skuId: line.skuId, binId: line.fromBinId });
    const to = (line: StockMove) => ({ skuId: line.skuId, binId: line.toBinId });
    const levels = await lockLevels(
      tx,
      lines.flatMap((line) => [from(line), to(line)]),
      { create: true },
    );
    for (const line of lines) {
      const source = levelAt(levels, from(line));
      const target = levelAt(levels, to(line));
      if (source.id === target.id) throw new InvalidInputError('Choose two different bins');
      if (source.warehouseId !== target.warehouseId) {
        throw new InvalidInputError('Stock can only be moved inside one warehouse');
      }
      if (line.expectedOnHand !== undefined) assertUnchanged(source, line.expectedOnHand);
    }
    const changes = lines.flatMap((line) => {
      const reserved = line.reserved ? line.quantity : 0;
      return [
        { ...from(line), onHand: -line.quantity, reserved: -reserved },
        { ...to(line), onHand: line.quantity, reserved },
      ];
    });
    await writeChanges(tx, 'move', levels, changes, request);
  }

  /**
   * Corrects a bin to what somebody counted, and audits it. Refused when the stock is
   * no longer what they saw, or when it would drop below what is reserved.
   */
  async adjust(tx: Tx, caller: Caller, input: AdjustStockInput): Promise<AdjustedStock> {
    const { expectedOnHand, countedOnHand, reason } = input;
    const levels = await lockLevels(tx, [input], { create: true });
    const level = levelAt(levels, input);
    assertUnchanged(level, expectedOnHand);
    const { skuId, binId, customerId, onHand, reserved } = level;
    if (countedOnHand < reserved) {
      throw new ConflictError(
        `${reserved} of these are reserved for orders. Release them first`,
        'stock_reserved',
        { reserved },
      );
    }

    const change = { skuId, binId, onHand: countedOnHand - onHand, reserved: 0 };
    await writeChanges(tx, 'adjust', levels, [change], { caller, reason });
    await this.audit.record(
      caller,
      {
        action: 'stock.adjusted',
        entity: { type: 'sku', id: skuId },
        customerId,
        details: { binId, from: onHand, to: countedOnHand, reason },
      },
      tx,
    );
    return { skuId, binId, onHand: countedOnHand, reserved, available: countedOnHand - reserved };
  }

  private async apply(
    tx: Tx,
    kind: keyof typeof EFFECTS,
    request: StockRequest<StockLine>,
  ): Promise<void> {
    const { lines } = request;
    lines.forEach(assertQuantity);
    if (lines.length === 0) return;

    const levels = await lockLevels(tx, lines, { create: kind === 'receive' });
    if (kind === 'receive') lines.forEach((line) => levelAt(levels, line));
    const changes = lines.map(({ skuId, binId, quantity }) => ({
      skuId,
      binId,
      onHand: EFFECTS[kind].onHand * quantity,
      reserved: EFFECTS[kind].reserved * quantity,
    }));
    await writeChanges(tx, kind, levels, changes, request);
  }
}

/**
 * Locks the stock levels until the transaction ends. Every caller takes them in the
 * order of the key, first to create and then to lock, so nobody waits in a circle.
 *
 * `NO KEY UPDATE` is the lock that an `UPDATE` takes. `FOR UPDATE` would also block
 * inserts that only refer to a level, for no benefit.
 */
async function lockLevels(
  tx: Tx,
  positions: Position[],
  { create }: { create: boolean },
): Promise<LockedLevels> {
  const keys = Prisma.join(
    positions.map(({ skuId, binId }) => Prisma.sql`(${skuId}::uuid, ${binId}::uuid)`),
  );
  if (create) {
    // A row that does not exist cannot be locked, so two first receipts would both insert.
    await tx.$executeRaw`
      INSERT INTO stock_levels (sku_id, bin_id, customer_id)
      SELECT s.id, b.id, s.customer_id
      FROM (VALUES ${keys}) AS k (sku_id, bin_id)
      JOIN skus s ON s.id = k.sku_id
      JOIN bins b ON b.id = k.bin_id
      ORDER BY s.id, b.id
      ON CONFLICT (sku_id, bin_id) DO NOTHING`;
  }
  const levels = await tx.$queryRaw<LockedLevel[]>`
    SELECT l.id, l.sku_id AS "skuId", l.bin_id AS "binId", l.customer_id AS "customerId",
           b.warehouse_id AS "warehouseId", l.on_hand AS "onHand", l.reserved
    FROM stock_levels l
    JOIN bins b ON b.id = l.bin_id
    WHERE (l.sku_id, l.bin_id) IN (${keys})
    ORDER BY l.sku_id, l.bin_id
    FOR NO KEY UPDATE OF l`;
  return new Map(levels.map((level) => [keyOf(level), level]));
}

/** Checks the outcome of all changes together, then writes levels and movements. */
async function writeChanges(
  tx: Tx,
  kind: StockMovementKind,
  levels: LockedLevels,
  changes: Change[],
  { caller, cause, reason }: Omit<StockRequest<never>, 'lines'> & { reason?: string },
): Promise<void> {
  const totals = addUp(changes);
  assertEnough(levels, totals);

  await tx.$executeRaw`
    UPDATE stock_levels l
    SET on_hand = l.on_hand + c.on_hand, reserved = l.reserved + c.reserved, updated_at = now()
    FROM (VALUES ${Prisma.join(
      totals.map((total) => {
        const { id } = levelAt(levels, total);
        return Prisma.sql`(${id}::uuid, ${total.onHand}::int, ${total.reserved}::int)`;
      }),
    )}) AS c (id, on_hand, reserved)
    WHERE l.id = c.id`;

  await tx.stockMovement.createMany({
    data: changes.map((change) => {
      const { skuId, binId, customerId } = levelAt(levels, change);
      return {
        kind,
        skuId,
        binId,
        customerId,
        onHandChange: change.onHand,
        reservedChange: change.reserved,
        causeType: cause?.type,
        causeId: cause?.id,
        reason,
        actorType: caller.kind,
        actorId: caller.actorId,
      };
    }),
  });
}

/** One total per stock level, because a request may name the same bin on two lines. */
function addUp(changes: Change[]): Change[] {
  const totals = new Map<string, Change>();
  for (const change of changes) {
    const total = totals.get(keyOf(change));
    if (total) {
      total.onHand += change.onHand;
      total.reserved += change.reserved;
    } else {
      totals.set(keyOf(change), { ...change });
    }
  }
  return [...totals.values()];
}

/** The check constraints on the table say the same, without telling which line is short. */
function assertEnough(levels: LockedLevels, totals: Change[]): void {
  const notReserved: object[] = [];
  const tooFew: object[] = [];
  for (const { skuId, binId, ...change } of totals) {
    const { onHand, reserved } = levels.get(keyOf({ skuId, binId })) ?? { onHand: 0, reserved: 0 };
    if (reserved + change.reserved < 0) {
      notReserved.push({ skuId, binId, requested: -change.reserved, reserved });
    } else if (onHand + change.onHand < reserved + change.reserved) {
      const requested = change.reserved - change.onHand;
      tooFew.push({ skuId, binId, requested, available: onHand - reserved });
    }
  }
  if (notReserved.length > 0) {
    throw new ConflictError('More than what is reserved', 'not_reserved', notReserved);
  }
  if (tooFew.length > 0) {
    throw new ConflictError('Not enough stock', 'insufficient_stock', tooFew);
  }
}

function levelAt(levels: LockedLevels, position: Position): LockedLevel {
  const level = levels.get(keyOf(position));
  if (!level) throw new NotFoundError('SKU or bin');
  return level;
}

function assertUnchanged({ onHand }: LockedLevel, expectedOnHand: number): void {
  if (onHand === expectedOnHand) return;
  throw new ConflictError(
    'The stock has changed since you looked. Check it again',
    'stock_changed',
    { onHand },
  );
}

/** PostgreSQL returns UUIDs in lower case, callers may not. */
function keyOf({ skuId, binId }: Position): string {
  return `${skuId}/${binId}`.toLowerCase();
}

function assertQuantity({ quantity }: { quantity: number }): void {
  if (!Number.isSafeInteger(quantity) || quantity <= 0) {
    throw new InvalidInputError('A quantity must be a whole number above zero');
  }
}

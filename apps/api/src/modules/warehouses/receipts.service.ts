import type {
  ArriveReceiptInput,
  CountReceiptInput,
  CreateReceiptInput,
  CustomerRef,
  ListReceiptsQuery,
  Page,
  ReceiptDetail,
  ReceiptSummary,
} from '@haulboard/contracts';
import { Prisma } from '@haulboard/db';
import { Injectable } from '@nestjs/common';
import { seesAllAccounts, type Caller } from '../../platform/auth/auth-context';
import { customerForWrite, scopeToTenant } from '../../platform/auth/tenant';
import { ConflictError, InvalidInputError, NotFoundError } from '../../platform/http/errors';
import { afterCursor, toPage } from '../../platform/http/pagination';
import { OutboxService } from '../../platform/outbox/outbox.service';
import { PrismaService, type Tx } from '../../platform/prisma/prisma.service';
import { containsText } from '../../platform/prisma/search';
import { CustomersService } from '../customers/customers.service';
import { isForeignKeyViolation } from './db-errors';
import { StockService } from './stock.service';

const withWarehouse = {
  warehouse: { select: { id: true, code: true, name: true } },
} satisfies Prisma.InboundReceiptInclude;

const withLines = {
  ...withWarehouse,
  dockBin: { select: { id: true, code: true, zone: true, kind: true } },
  lines: {
    include: { sku: { select: { id: true, code: true, name: true } } },
    orderBy: { sku: { code: 'asc' } },
  },
} satisfies Prisma.InboundReceiptInclude;

type SummaryRow = Prisma.InboundReceiptGetPayload<{ include: typeof withWarehouse }>;
type DetailRow = Prisma.InboundReceiptGetPayload<{ include: typeof withLines }>;
type LockedReceipt = Prisma.InboundReceiptGetPayload<{ include: { lines: true } }>;

/**
 * Goods on their way in: announced, arrived, counted, completed. Nothing here is stock
 * until `complete`. Every step locks the receipt first, so two people who work on the
 * same one take turns.
 */
@Injectable()
export class ReceiptsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly customers: CustomersService,
    private readonly stock: StockService,
    private readonly outbox: OutboxService,
  ) {}

  async create(caller: Caller, input: CreateReceiptInput): Promise<ReceiptDetail> {
    const { warehouseId, customerRef, expectedOn, lines } = input;
    const id = await this.prisma.transaction(async (tx) => {
      const customer = await this.customers.requireActive(
        customerForWrite(caller, input.customerId),
        tx,
      );
      await assertSkusOf(tx, customer.id, lines);
      const receipt = await tx.inboundReceipt
        .create({
          data: {
            customerId: customer.id,
            warehouseId,
            customerRef,
            expectedOn: expectedOn ? new Date(expectedOn) : null,
            createdById: caller.kind === 'user' ? caller.actorId : null,
          },
        })
        .catch((error: unknown) => {
          if (isForeignKeyViolation(error)) throw new NotFoundError('Warehouse');
          throw error;
        });
      await tx.inboundReceiptLine.createMany({
        data: lines.map((line) => ({ ...line, receiptId: receipt.id, customerId: customer.id })),
      });
      return receipt.id;
    });
    return this.get(caller, id);
  }

  async list(caller: Caller, query: ListReceiptsQuery): Promise<Page<ReceiptSummary>> {
    const { status, warehouseId, customerId, q, cursor, limit } = query;
    const text = q ? containsText(q) : undefined;
    const rows = await this.prisma.client.inboundReceipt.findMany({
      where: scopeToTenant(caller, {
        status,
        warehouseId,
        customerId,
        ...(text && { OR: [{ reference: text }, { customerRef: text }] }),
        ...afterCursor(cursor),
      }),
      include: withWarehouse,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    });
    const { items, nextCursor } = toPage(rows, limit);
    const customers = await this.customers.refs(items.map((row) => row.customerId));
    return {
      items: items.map((row) => toSummary(row, customers.get(row.customerId)!)),
      nextCursor,
    };
  }

  async get(caller: Caller, id: string): Promise<ReceiptDetail> {
    const row = await this.prisma.client.inboundReceipt.findFirst({
      where: scopeToTenant(caller, { id }),
      include: withLines,
    });
    if (!row) throw new NotFoundError('Receipt');
    const customers = await this.customers.refs([row.customerId]);
    const detail = toDetail(row, customers.get(row.customerId)!);
    if (seesAllAccounts(caller)) return { ...detail, dockBin: row.dockBin };
    return row.status === 'completed' ? detail : withoutCounts(detail);
  }

  /** The goods stand in this dock bin. Can be corrected until the receipt is completed. */
  async arrive(caller: Caller, id: string, input: ArriveReceiptInput): Promise<ReceiptDetail> {
    await this.prisma.transaction(async (tx) => {
      const { status, warehouseId } = await this.lockOpen(tx, caller, id);
      const bin = await tx.bin.findFirst({
        where: { id: input.dockBinId, warehouseId, kind: 'dock' },
      });
      if (!bin) throw new InvalidInputError('Choose a dock bin of the warehouse of this receipt');
      const dockBinId = bin.id;
      await tx.inboundReceipt.update({
        where: { id },
        data:
          status === 'expected'
            ? { dockBinId, status: 'arrived', arrivedAt: new Date() }
            : { dockBinId },
      });
    });
    return this.get(caller, id);
  }

  /** Sets the counted totals of these items. An item without a line gets one, expecting 0. */
  async count(caller: Caller, id: string, { lines }: CountReceiptInput): Promise<ReceiptDetail> {
    await this.prisma.transaction(async (tx) => {
      const { status, customerId, lines: before } = await this.lockOpen(tx, caller, id);
      if (status === 'expected') throw notArrived();
      const countedById = caller.kind === 'user' ? caller.actorId : null;
      assertNoCountIsLost(before, lines, countedById);
      await assertSkusOf(tx, customerId, lines);
      const values = lines.map(
        (line) =>
          Prisma.sql`(${id}::uuid, ${customerId}::uuid, ${line.skuId}::uuid, 0, ${line.countedQuantity}::int, ${countedById}::uuid)`,
      );
      await tx.$executeRaw`
        INSERT INTO inbound_receipt_lines
          (receipt_id, customer_id, sku_id, expected_quantity, counted_quantity, counted_by_id)
        VALUES ${Prisma.join(values)}
        ON CONFLICT (receipt_id, sku_id) DO UPDATE
        SET counted_quantity = EXCLUDED.counted_quantity, counted_by_id = EXCLUDED.counted_by_id`;
      await tx.inboundReceipt.update({ where: { id }, data: { status: 'counting' } });
    });
    return this.get(caller, id);
  }

  /** Puts what was counted into stock, in the dock bin. Completing again changes nothing. */
  async complete(caller: Caller, id: string): Promise<ReceiptDetail> {
    await this.prisma.transaction(async (tx) => {
      const receipt = await this.lock(tx, caller, id);
      if (receipt.status === 'completed') return;

      const { reference, customerId, warehouseId, dockBinId, lines } = receipt;
      if (!dockBinId) throw notArrived();
      const uncounted = lines.filter((line) => line.countedQuantity === null);
      if (uncounted.length > 0) {
        throw new ConflictError(
          'Count every item first, and enter 0 for what did not come',
          'not_counted',
          { skuIds: uncounted.map((line) => line.skuId) },
        );
      }

      const different = lines.filter((line) => line.countedQuantity !== line.expectedQuantity);

      const completedAt = new Date();
      await tx.inboundReceipt.update({
        where: { id },
        data: { status: 'completed', completedAt },
      });
      await this.stock.receive(tx, {
        caller,
        cause: { type: 'receipt', id },
        lines: lines.flatMap(({ skuId, countedQuantity }) =>
          countedQuantity ? [{ skuId, binId: dockBinId, quantity: countedQuantity }] : [],
        ),
      });
      await this.outbox.publish(tx, {
        type: 'receipt.completed',
        aggregate: { type: 'receipt', id },
        customerId,
        occurredAt: completedAt,
        payload: { receiptId: id, reference, warehouseId, discrepancies: different.length },
      });
    });
    return this.get(caller, id);
  }

  private async lock(tx: Tx, caller: Caller, id: string): Promise<LockedReceipt> {
    await tx.$queryRaw`SELECT 1 FROM inbound_receipts WHERE id = ${id}::uuid FOR NO KEY UPDATE`;
    const receipt = await tx.inboundReceipt.findFirst({
      where: scopeToTenant(caller, { id }),
      include: { lines: true },
    });
    if (!receipt) throw new NotFoundError('Receipt');
    return receipt;
  }

  private async lockOpen(tx: Tx, caller: Caller, id: string): Promise<LockedReceipt> {
    const receipt = await this.lock(tx, caller, id);
    if (receipt.status === 'completed') {
      throw new ConflictError(
        'This receipt is completed. Adjust the stock if the count was wrong',
        'receipt_completed',
      );
    }
    return receipt;
  }
}

const notArrived = () =>
  new ConflictError('This receipt has not arrived yet. Choose its dock bin first', 'not_arrived');

/**
 * Two people can count the same item, each on another pallet. The second has to know, also
 * when both pallets have the same number. The same number from the same person is a repeat.
 */
function assertNoCountIsLost(
  before: LockedReceipt['lines'],
  lines: CountReceiptInput['lines'],
  countedById: string | null,
): void {
  const stored = new Map(before.map((line) => [line.skuId, line]));
  const changed = lines.flatMap(({ skuId, countedQuantity, previousCount }) => {
    const line = stored.get(skuId);
    const current = line?.countedQuantity ?? null;
    const isRepeat = current === countedQuantity && line?.countedById === countedById;
    return current === previousCount || isRepeat ? [] : [{ skuId, countedQuantity: current }];
  });
  if (changed.length > 0) {
    throw new ConflictError(
      'Somebody else has counted this too. Check whether it was the same goods',
      'count_changed',
      changed,
    );
  }
}

/** The foreign key says the same, without telling which item it is. */
async function assertSkusOf(tx: Tx, customerId: string, lines: { skuId: string }[]): Promise<void> {
  const skuIds = lines.map(({ skuId }) => skuId);
  const found = await tx.sku.findMany({
    where: { customerId, id: { in: skuIds } },
    select: { id: true },
  });
  const known = new Set(found.map(({ id }) => id));
  const unknown = skuIds.filter((id) => !known.has(id));
  if (unknown.length > 0) {
    throw new InvalidInputError('This account has no such item. Add it first', { skuIds: unknown });
  }
}

function toSummary(row: SummaryRow, customer: CustomerRef): ReceiptSummary {
  return {
    id: row.id,
    reference: row.reference,
    customer,
    customerRef: row.customerRef,
    warehouse: row.warehouse,
    status: row.status,
    expectedOn: row.expectedOn?.toISOString().slice(0, 10) ?? null,
    arrivedAt: row.arrivedAt?.toISOString() ?? null,
    completedAt: row.completedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

function toDetail(row: DetailRow, customer: CustomerRef): ReceiptDetail {
  return {
    ...toSummary(row, customer),
    lines: row.lines.map(({ sku, expectedQuantity, countedQuantity }) => ({
      sku,
      expectedQuantity,
      countedQuantity,
      difference: countedQuantity === null ? null : countedQuantity - expectedQuantity,
    })),
  };
}

/** For customers. Half of a count looks as if goods were missing. */
function withoutCounts(detail: ReceiptDetail): ReceiptDetail {
  const announced = detail.lines.filter((line) => line.expectedQuantity > 0);
  return {
    ...detail,
    lines: announced.map((line) => ({ ...line, countedQuantity: null, difference: null })),
  };
}

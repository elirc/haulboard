import type {
  CreateSkuInput,
  ListSkusQuery,
  Page,
  Sku,
  SkuStock,
  StockTotals,
  WarehouseStock,
} from '@haulboard/contracts';
import type { Sku as SkuRow } from '@haulboard/db';
import { Injectable } from '@nestjs/common';
import { seesAllAccounts, type Caller } from '../../platform/auth/auth-context';
import { customerForWrite, scopeToTenant } from '../../platform/auth/tenant';
import { ConflictError, InvalidInputError, NotFoundError } from '../../platform/http/errors';
import { afterCursor, toPage } from '../../platform/http/pagination';
import { PrismaService, type Tx } from '../../platform/prisma/prisma.service';
import { containsText, equalsText } from '../../platform/prisma/search';
import { isForeignKeyViolation, isUniqueViolation } from './db-errors';

@Injectable()
export class SkusService {
  constructor(private readonly prisma: PrismaService) {}

  async create(caller: Caller, { customerId, code, name }: CreateSkuInput): Promise<Sku> {
    const data = { customerId: customerForWrite(caller, customerId), code, name };
    try {
      return toSku(await this.prisma.client.sku.create({ data }));
    } catch (error) {
      if (isForeignKeyViolation(error)) throw new NotFoundError('Customer');
      if (isUniqueViolation(error)) {
        throw new ConflictError(`There is already a SKU ${code}`, 'code_taken');
      }
      throw error;
    }
  }

  async list(caller: Caller, query: ListSkusQuery): Promise<Page<Sku>> {
    const { customerId, q, code, cursor, limit } = query;
    const text = q ? containsText(q) : undefined;
    const rows = await this.prisma.client.sku.findMany({
      where: scopeToTenant(caller, {
        customerId,
        code: code ? equalsText(code) : undefined,
        ...(text && { OR: [{ code: text }, { name: text }] }),
        ...afterCursor(cursor),
      }),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    });
    const { items, nextCursor } = toPage(rows, limit);
    return { items: items.map(toSku), nextCursor };
  }

  async get(caller: Caller, id: string): Promise<Sku> {
    const row = await this.prisma.client.sku.findFirst({ where: scopeToTenant(caller, { id }) });
    if (!row) throw new NotFoundError('SKU');
    return toSku(row);
  }

  /**
   * For lists of items, such as an order. The foreign keys refuse the SKU of another
   * customer too, without telling which one it is.
   */
  async assertOwned(tx: Tx, customerId: string, lines: { skuId: string }[]): Promise<void> {
    const skuIds = lines.map(({ skuId }) => skuId);
    const found = await tx.sku.findMany({
      where: { customerId, id: { in: skuIds } },
      select: { id: true },
    });
    const known = new Set(found.map(({ id }) => id));
    const unknown = skuIds.filter((id) => !known.has(id));
    if (unknown.length > 0) {
      throw new InvalidInputError('This account has no such item. Add it first', {
        skuIds: unknown,
      });
    }
  }

  /** Where the SKU is. Customers get totals per warehouse, staff also see the bins. */
  async stock(caller: Caller, id: string): Promise<SkuStock> {
    const sku = await this.get(caller, id);
    const levels = await this.prisma.client.stockLevel.findMany({
      where: scopeToTenant(caller, { skuId: id, onHand: { gt: 0 } }),
      include: { bin: { include: { warehouse: true } } },
      orderBy: { bin: { code: 'asc' } },
    });

    const showBins = seesAllAccounts(caller);
    const warehouses = new Map<string, WarehouseStock>();
    for (const { bin, onHand, reserved } of levels) {
      const { id: warehouseId, code, name } = bin.warehouse;
      const totals = { onHand, reserved, available: onHand - reserved };
      const before: WarehouseStock = warehouses.get(warehouseId) ?? {
        warehouse: { id: warehouseId, code, name },
        bins: showBins ? [] : undefined,
        ...sum([]),
      };
      before.bins?.push({
        bin: { id: bin.id, code: bin.code, zone: bin.zone, kind: bin.kind },
        ...totals,
      });
      warehouses.set(warehouseId, { ...before, ...sum([before, totals]) });
    }
    const perWarehouse = [...warehouses.values()].sort((a, b) =>
      a.warehouse.code.localeCompare(b.warehouse.code),
    );
    return { sku, ...sum(perWarehouse), warehouses: perWarehouse };
  }
}

function sum(parts: StockTotals[]): StockTotals {
  const total = { onHand: 0, reserved: 0, available: 0 };
  for (const part of parts) {
    total.onHand += part.onHand;
    total.reserved += part.reserved;
    total.available += part.available;
  }
  return total;
}

function toSku({ id, customerId, code, name, createdAt }: SkuRow): Sku {
  return { id, customerId, code, name, createdAt: createdAt.toISOString() };
}

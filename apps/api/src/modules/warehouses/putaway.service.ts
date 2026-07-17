import type {
  BinRef,
  ListPutawayQuery,
  PutAwayInput,
  PutawayList,
  PutawaySuggestion,
} from '@haulboard/contracts';
import { Prisma } from '@haulboard/db';
import { Injectable } from '@nestjs/common';
import type { Caller } from '../../platform/auth/auth-context';
import { scopeToTenant } from '../../platform/auth/tenant';
import { InvalidInputError } from '../../platform/http/errors';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { containsText } from '../../platform/prisma/search';
import { CustomersService } from '../customers/customers.service';
import { SkusService } from './skus.service';
import { StockService } from './stock.service';
import { WarehousesService } from './warehouses.service';

const binRef = { id: true, code: true, zone: true, kind: true } satisfies Prisma.BinSelect;

/**
 * Brings goods from the dock to the shelves. The stock of the dock bins is the list of
 * work, so there is nothing else that has to be kept in step with it.
 */
@Injectable()
export class PutawayService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly warehouses: WarehousesService,
    private readonly skus: SkusService,
    private readonly customers: CustomersService,
    private readonly stock: StockService,
  ) {}

  async list(
    caller: Caller,
    warehouseId: string,
    { q, limit }: ListPutawayQuery,
  ): Promise<PutawayList> {
    await this.warehouses.get(warehouseId);
    const { stockLevel } = this.prisma.client;
    const text = q ? containsText(q) : undefined;
    const where = scopeToTenant(caller, {
      bin: { warehouseId, kind: 'dock' as const },
      onHand: { gt: stockLevel.fields.reserved },
      ...(text && { sku: { OR: [{ code: text }, { name: text }] } }),
    });
    const [total, rows] = await Promise.all([
      stockLevel.count({ where }),
      stockLevel.findMany({
        where,
        include: {
          sku: { select: { id: true, code: true, name: true } },
          bin: { select: binRef },
        },
        orderBy: [{ sku: { code: 'asc' } }, { id: 'asc' }],
        take: limit,
      }),
    ]);

    const [customers, suggestions] = await Promise.all([
      this.customers.refs(rows.map((row) => row.customerId)),
      this.suggest(warehouseId, [...new Set(rows.map((row) => row.skuId))]),
    ]);
    const items = rows.map(({ sku, customerId, bin, onHand, reserved }) => ({
      sku,
      customer: customers.get(customerId)!,
      bin,
      onHand,
      reserved,
      available: onHand - reserved,
      suggestion: suggestions.get(sku.id) ?? null,
    }));
    return { items, total };
  }

  async putAway(caller: Caller, warehouseId: string, input: PutAwayInput): Promise<void> {
    const { fromBinId, toBinId } = input;
    await this.warehouses.get(warehouseId);
    await this.skus.get(caller, input.skuId);
    const bins = await this.prisma.client.bin.count({
      where: {
        warehouseId,
        OR: [
          { id: fromBinId, kind: 'dock' },
          { id: toBinId, kind: 'storage' },
        ],
      },
    });
    if (bins !== 2) {
      throw new InvalidInputError('Choose a dock bin and a storage bin of this warehouse');
    }
    await this.prisma.transaction((tx) => this.stock.move(tx, { caller, lines: [input] }));
  }

  /**
   * First a bin that holds the item already, and of several the one with the fewest units,
   * because it probably has the most room. Then the empty bins in order of their code, a
   * different one for each item.
   */
  private async suggest(
    warehouseId: string,
    skuIds: string[],
  ): Promise<Map<string, PutawaySuggestion>> {
    const suggestions = new Map<string, PutawaySuggestion>();
    if (skuIds.length === 0) return suggestions;

    const holding = await this.prisma.client.$queryRaw<(BinRef & { skuId: string })[]>`
      SELECT DISTINCT ON (l.sku_id) l.sku_id AS "skuId", b.id, b.code, b.zone, b.kind::text
      FROM stock_levels l
      JOIN bins b ON b.id = l.bin_id
      WHERE l.sku_id IN (${Prisma.join(skuIds.map((id) => Prisma.sql`${id}::uuid`))})
        AND l.on_hand > 0
        AND b.warehouse_id = ${warehouseId}::uuid
        AND b.kind = 'storage'
      ORDER BY l.sku_id, l.on_hand, b.code`;
    for (const { skuId, ...bin } of holding) suggestions.set(skuId, { bin, reason: 'same_sku' });

    const homeless = skuIds.filter((id) => !suggestions.has(id));
    const empty = await this.prisma.client.bin.findMany({
      where: { warehouseId, kind: 'storage', stockLevels: { none: { onHand: { gt: 0 } } } },
      select: binRef,
      orderBy: { code: 'asc' },
      take: homeless.length,
    });
    empty.forEach((bin, index) => suggestions.set(homeless[index]!, { bin, reason: 'empty' }));
    return suggestions;
  }
}

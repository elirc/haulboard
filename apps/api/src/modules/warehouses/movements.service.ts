import type {
  ListMovementsQuery,
  StockMovementList,
  StockMovementView,
} from '@haulboard/contracts';
import type { Prisma } from '@haulboard/db';
import { Injectable } from '@nestjs/common';
import type { Caller } from '../../platform/auth/auth-context';
import { scopeToTenant } from '../../platform/auth/tenant';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { binRef, skuRef } from './refs';
import { WarehousesService } from './warehouses.service';

const withPlace = {
  sku: { select: skuRef },
  bin: { select: binRef },
} satisfies Prisma.StockMovementInclude;

type MovementRow = Prisma.StockMovementGetPayload<{ include: typeof withPlace }>;

/** Reads what `StockService` wrote. */
@Injectable()
export class MovementsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly warehouses: WarehousesService,
  ) {}

  async list(
    caller: Caller,
    warehouseId: string,
    { skuId, limit }: ListMovementsQuery,
  ): Promise<StockMovementList> {
    await this.warehouses.get(warehouseId);
    const rows = await this.prisma.client.stockMovement.findMany({
      where: scopeToTenant(caller, { skuId, bin: { warehouseId } }),
      include: withPlace,
      // The number goes up with every movement, also when two have the same time.
      orderBy: { id: 'desc' },
      take: limit,
    });
    return { items: rows.map(toView) };
  }
}

function toView(row: MovementRow): StockMovementView {
  const { id, kind, sku, bin, onHandChange, reservedChange, causeType, causeId, reason } = row;
  return {
    id: String(id),
    kind,
    sku,
    bin,
    onHandChange,
    reservedChange,
    cause: causeType && causeId ? { type: causeType, id: causeId } : null,
    reason,
    createdAt: row.createdAt.toISOString(),
  };
}

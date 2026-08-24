import type {
  Address,
  Bin,
  CreateBinInput,
  CreateWarehouseInput,
  ListBinsQuery,
  Page,
  PageQuery,
  Warehouse,
} from '@haulboard/contracts';
import type { Bin as BinRow, Warehouse as WarehouseRow } from '@haulboard/db';
import { Injectable } from '@nestjs/common';
import { ConflictError, NotFoundError } from '../../platform/http/errors';
import { afterCursor, toPage } from '../../platform/http/pagination';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { isForeignKeyViolation, isUniqueViolation } from './db-errors';

const NEWEST_FIRST = [{ createdAt: 'desc' as const }, { id: 'desc' as const }];

/** Warehouses and bins belong to us, not to a customer, so there is no tenant scope here. */
@Injectable()
export class WarehousesService {
  constructor(private readonly prisma: PrismaService) {}

  async create(input: CreateWarehouseInput): Promise<Warehouse> {
    try {
      return toWarehouse(await this.prisma.client.warehouse.create({ data: input }));
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictError(`There is already a warehouse ${input.code}`, 'code_taken');
      }
      throw error;
    }
  }

  async list({ cursor, limit }: PageQuery): Promise<Page<Warehouse>> {
    const rows = await this.prisma.client.warehouse.findMany({
      where: afterCursor(cursor),
      orderBy: NEWEST_FIRST,
      take: limit + 1,
    });
    const { items, nextCursor } = toPage(rows, limit);
    return { items: items.map(toWarehouse), nextCursor };
  }

  async get(id: string): Promise<Warehouse> {
    const row = await this.prisma.client.warehouse.findUnique({ where: { id } });
    if (!row) throw new NotFoundError('Warehouse');
    return toWarehouse(row);
  }

  async createBin(warehouseId: string, input: CreateBinInput): Promise<Bin> {
    try {
      return toBin(await this.prisma.client.bin.create({ data: { ...input, warehouseId } }));
    } catch (error) {
      if (isForeignKeyViolation(error)) throw new NotFoundError('Warehouse');
      if (isUniqueViolation(error)) {
        throw new ConflictError(`This warehouse already has a bin ${input.code}`, 'code_taken');
      }
      throw error;
    }
  }

  async listBins(warehouseId: string, query: ListBinsQuery): Promise<Page<Bin>> {
    const { cursor, limit, kind, code } = query;
    await this.get(warehouseId);
    const rows = await this.prisma.client.bin.findMany({
      where: { warehouseId, kind, code, ...afterCursor(cursor) },
      orderBy: NEWEST_FIRST,
      take: limit + 1,
    });
    const { items, nextCursor } = toPage(rows, limit);
    return { items: items.map(toBin), nextCursor };
  }
}

function toWarehouse(row: WarehouseRow): Warehouse {
  const { id, code, name, timeZone, address, createdAt } = row;
  return {
    id,
    code,
    name,
    timeZone,
    address: address as unknown as Address,
    createdAt: createdAt.toISOString(),
  };
}

function toBin({ id, warehouseId, code, zone, kind, createdAt }: BinRow): Bin {
  return { id, warehouseId, code, zone, kind, createdAt: createdAt.toISOString() };
}

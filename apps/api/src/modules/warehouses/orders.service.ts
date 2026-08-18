import type {
  Address,
  CreateOrderInput,
  CustomerRef,
  ListOrdersQuery,
  OrderDetail,
  OrderPackage,
  OrderPick,
  OrderShipment,
  OrderSummary,
  Page,
} from '@haulboard/contracts';
import type { Prisma } from '@haulboard/db';
import { Injectable } from '@nestjs/common';
import { seesAllAccounts, type Caller } from '../../platform/auth/auth-context';
import { customerForWrite, scopeToTenant } from '../../platform/auth/tenant';
import { ConflictError, NotFoundError } from '../../platform/http/errors';
import { afterCursor, toPage } from '../../platform/http/pagination';
import { PrismaService, type Tx } from '../../platform/prisma/prisma.service';
import { containsText } from '../../platform/prisma/search';
import { CustomersService } from '../customers/customers.service';
import { ShipmentsService } from '../shipments/shipments.service';
import { planPicks } from './pick-plan';
import { SkusService } from './skus.service';
import { StockService } from './stock.service';
import { WarehousesService } from './warehouses.service';

const withWarehouse = {
  warehouse: { select: { id: true, code: true, name: true } },
} satisfies Prisma.OrderInclude;

const skuRef = { id: true, code: true, name: true } satisfies Prisma.SkuSelect;

const withLines = {
  ...withWarehouse,
  packages: {
    include: {
      lines: { include: { sku: { select: skuRef } }, orderBy: { sku: { code: 'asc' } } },
    },
    orderBy: { number: 'asc' },
  },
  lines: {
    include: {
      sku: { select: skuRef },
      picks: {
        include: {
          level: { select: { bin: { select: { id: true, code: true, zone: true, kind: true } } } },
        },
      },
    },
    orderBy: { sku: { code: 'asc' } },
  },
} satisfies Prisma.OrderInclude;

type SummaryRow = Prisma.OrderGetPayload<{ include: typeof withWarehouse }>;
type DetailRow = Prisma.OrderGetPayload<{ include: typeof withLines }>;
export type LockedOrder = Prisma.OrderGetPayload<{ include: { lines: true } }>;

@Injectable()
export class OrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly customers: CustomersService,
    private readonly warehouses: WarehousesService,
    private readonly skus: SkusService,
    private readonly stock: StockService,
    private readonly shipments: ShipmentsService,
  ) {}

  async create(caller: Caller, input: CreateOrderInput): Promise<OrderDetail> {
    const { customerId: requested, lines, ...order } = input;
    await this.warehouses.get(order.warehouseId);
    const id = await this.prisma.transaction(async (tx) => {
      const { id: customerId } = await this.customers.requireActive(
        customerForWrite(caller, requested),
        tx,
      );
      await this.skus.assertOwned(tx, customerId, lines);
      const { id: orderId } = await tx.order.create({
        data: {
          ...order,
          customerId,
          createdById: caller.kind === 'user' ? caller.actorId : null,
        },
      });
      await tx.orderLine.createMany({
        data: lines.map((line) => ({ ...line, orderId, customerId })),
      });
      return orderId;
    });
    return this.get(caller, id);
  }

  async list(caller: Caller, query: ListOrdersQuery): Promise<Page<OrderSummary>> {
    const { status, warehouseId, customerId, q, cursor, limit } = query;
    const text = q ? containsText(q) : undefined;
    const rows = await this.prisma.client.order.findMany({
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

  async get(caller: Caller, id: string): Promise<OrderDetail> {
    const row = await this.prisma.client.order.findFirst({
      where: scopeToTenant(caller, { id }),
      include: withLines,
    });
    if (!row) throw new NotFoundError('Order');
    const customers = await this.customers.refs([row.customerId]);
    return {
      ...toSummary(row, customers.get(row.customerId)!),
      lines: row.lines.map(({ sku, quantity, picks }) => ({
        sku,
        quantity,
        pickedQuantity: picks.reduce((sum, pick) => sum + (pick.pickedQuantity ?? 0), 0),
      })),
      picks: seesAllAccounts(caller) ? toPicks(row) : undefined,
      packages: row.packages.map(toPackage),
      shipment: await this.shipmentOf(caller, row),
    };
  }

  /**
   * Reserves every unit of the order and writes down from which bins to pick it, or
   * changes nothing. An order that is allocated already stays as it is.
   */
  async allocate(caller: Caller, id: string): Promise<OrderDetail> {
    await this.prisma.transaction(async (tx) => {
      const { status, warehouseId, customerId, lines } = await this.lock(tx, caller, id);
      if (status !== 'new') return;
      // The account can be suspended by now. Then nothing we pick would get a shipment.
      await this.customers.requireActive(customerId, tx);

      const skuIds = lines.map(({ skuId }) => skuId);
      const available = await this.stock.lockAvailable(tx, warehouseId, skuIds);
      const { picks, short } = planPicks(lines, available);
      if (short.length > 0) {
        throw new ConflictError('Not enough stock for this order', 'insufficient_stock', short);
      }
      await this.stock.reserve(tx, { caller, cause: { type: 'order', id }, lines: picks });
      await tx.pickTask.createMany({
        data: picks.map((pick) => ({ ...pick, orderId: id, customerId })),
      });
      await tx.order.update({
        where: { id },
        data: { status: 'allocated', allocatedAt: new Date() },
      });
    });
    return this.get(caller, id);
  }

  /** For a change of the order. Comes before the locks on shipments and stock. */
  async lock(tx: Tx, caller: Caller, id: string): Promise<LockedOrder> {
    await tx.$queryRaw`SELECT 1 FROM orders WHERE id = ${id}::uuid FOR NO KEY UPDATE`;
    const order = await tx.order.findFirst({
      where: scopeToTenant(caller, { id }),
      include: { lines: true },
    });
    if (!order) throw new NotFoundError('Order');
    return order;
  }

  private async shipmentOf(caller: Caller, row: DetailRow): Promise<OrderShipment | null> {
    // One shipment takes all packages of an order.
    const [first] = row.packages;
    if (!first) return null;
    const { id, reference, status } = await this.shipments.get(caller, first.shipmentId);
    return { id, reference, status };
  }
}

function toSummary(row: SummaryRow, customer: CustomerRef): OrderSummary {
  return {
    id: row.id,
    reference: row.reference,
    customer,
    customerRef: row.customerRef,
    warehouse: row.warehouse,
    status: row.status,
    serviceLevel: row.serviceLevel,
    // Checked with `addressSchema` when it was written.
    shipTo: row.shipTo as unknown as Address,
    allocatedAt: row.allocatedAt?.toISOString() ?? null,
    pickedAt: row.pickedAt?.toISOString() ?? null,
    packedAt: row.packedAt?.toISOString() ?? null,
    dispatchedAt: row.dispatchedAt?.toISOString() ?? null,
    cancelledAt: row.cancelledAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

function toPackage({ lines, ...row }: DetailRow['packages'][number]): OrderPackage {
  return {
    id: row.id,
    number: row.number,
    weightGrams: row.weightGrams,
    lengthMm: row.lengthMm,
    widthMm: row.widthMm,
    heightMm: row.heightMm,
    lines: lines.map(({ sku, quantity }) => ({ sku, quantity })),
  };
}

function toPicks({ lines }: DetailRow): OrderPick[] {
  return lines
    .flatMap(({ sku, picks }) =>
      picks.map(({ id, quantity, status, pickedQuantity, level }) => ({
        id,
        sku,
        bin: level.bin,
        quantity,
        status,
        pickedQuantity,
      })),
    )
    .sort((a, b) => a.bin.code.localeCompare(b.bin.code));
}

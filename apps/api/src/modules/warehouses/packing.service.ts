import type { Address, OrderDetail, PackOrderInput, ParcelInput } from '@haulboard/contracts';
import { Injectable } from '@nestjs/common';
import type { Caller } from '../../platform/auth/auth-context';
import { ConflictError, InvalidInputError } from '../../platform/http/errors';
import { OutboxService } from '../../platform/outbox/outbox.service';
import { PrismaService, type Tx } from '../../platform/prisma/prisma.service';
import { ShipmentsService } from '../shipments/shipments.service';
import { OrdersService, type LockedOrder } from './orders.service';

type ParcelSize = Omit<ParcelInput, 'description'>;
type Units = { skuId: string; quantity: number };

/** Puts what was picked into packages, and asks the shipments module for a shipment. */
@Injectable()
export class PackingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly orders: OrdersService,
    private readonly shipments: ShipmentsService,
    private readonly outbox: OutboxService,
  ) {}

  /** All packages at once, because they are the parcels of one shipment. */
  async pack(caller: Caller, id: string, { packages }: PackOrderInput): Promise<OrderDetail> {
    await this.prisma.transaction(async (tx) => {
      const order = await this.orders.lock(tx, caller, id);
      const { status, reference, customerId } = order;
      if (status !== 'picked') {
        throw new ConflictError(
          `An order is packed once, after picking. This one is ${status}`,
          'order_not_picked',
          { status },
        );
      }
      const different = compareUnits(
        await pickedUnits(tx, id),
        packages.flatMap(({ lines }) => lines),
      );
      if (different.length > 0) {
        throw new InvalidInputError('The packages have to hold exactly what was picked', different);
      }

      const shipmentId = await this.createShipment(tx, caller, order, packages);
      const created = await tx.package.createManyAndReturn({
        data: packages.map((pack, index) => ({
          ...sizeOf(pack),
          orderId: id,
          customerId,
          shipmentId,
          number: index + 1,
        })),
        select: { id: true, number: true },
      });
      await tx.packageLine.createMany({
        data: created.flatMap(({ id: packageId, number }) =>
          packages[number - 1]!.lines.map((line) => ({ ...line, packageId, customerId })),
        ),
      });

      const packedAt = new Date();
      await tx.order.update({ where: { id }, data: { status: 'packed', packedAt } });
      await this.outbox.publish(tx, {
        type: 'order.packed',
        aggregate: { type: 'order', id },
        customerId,
        occurredAt: packedAt,
        payload: {
          orderId: id,
          reference,
          packageIds: created.map(({ id: packageId }) => packageId),
          shipmentId,
        },
      });
    });
    return this.orders.get(caller, id);
  }

  /** The same packages again, after somebody cancelled their shipment. */
  async replaceShipment(caller: Caller, id: string): Promise<OrderDetail> {
    const { shipment: old } = await this.orders.get(caller, id);
    const refuse = () =>
      new ConflictError(
        'Only a packed order whose shipment was cancelled gets a new one',
        'shipment_not_cancelled',
      );
    // Nothing leads out of `cancelled`, so this is still true under the lock.
    if (old?.status !== 'cancelled') throw refuse();

    await this.prisma.transaction(async (tx) => {
      const order = await this.orders.lock(tx, caller, id);
      const packages = await tx.package.findMany({
        where: { orderId: id, shipmentId: old.id },
        orderBy: { number: 'asc' },
      });
      // None are left when somebody else was faster.
      if (order.status !== 'packed' || packages.length === 0) throw refuse();
      const shipmentId = await this.createShipment(tx, caller, order, packages);
      await tx.package.updateMany({ where: { orderId: id }, data: { shipmentId } });
    });
    return this.orders.get(caller, id);
  }

  private async createShipment(
    tx: Tx,
    caller: Caller,
    order: LockedOrder,
    packages: readonly ParcelSize[],
  ): Promise<string> {
    const { reference, customerRef, customerId, warehouseId, serviceLevel, shipTo } = order;
    const { address } = await tx.warehouse.findUniqueOrThrow({
      where: { id: warehouseId },
      select: { address: true },
    });
    const { id } = await this.shipments.createIn(tx, caller, {
      customerId,
      serviceLevel,
      // Both were checked with `addressSchema` when they were written.
      origin: address as unknown as Address,
      destination: shipTo as unknown as Address,
      customerRef: customerRef ?? reference,
      parcels: packages.map((pack, index) => ({
        ...sizeOf(pack),
        description: `${reference}, ${index + 1} of ${packages.length}`,
      })),
    });
    return id;
  }
}

function sizeOf({ weightGrams, lengthMm, widthMm, heightMm }: ParcelSize): ParcelSize {
  return { weightGrams, lengthMm, widthMm, heightMm };
}

async function pickedUnits(tx: Tx, orderId: string): Promise<Units[]> {
  const tasks = await tx.pickTask.findMany({ where: { orderId } });
  return tasks.map(({ skuId, pickedQuantity }) => ({ skuId, quantity: pickedQuantity ?? 0 }));
}

/** The items of which more or fewer units are packed than were picked. */
function compareUnits(picked: readonly Units[], packed: readonly Units[]) {
  const totals = new Map<string, { picked: number; packed: number }>();
  const add = (skuId: string, side: 'picked' | 'packed', quantity: number) => {
    const total = totals.get(skuId) ?? { picked: 0, packed: 0 };
    total[side] += quantity;
    totals.set(skuId, total);
  };
  for (const { skuId, quantity } of picked) add(skuId, 'picked', quantity);
  for (const { skuId, quantity } of packed) add(skuId, 'packed', quantity);
  return [...totals]
    .map(([skuId, total]) => ({ skuId, ...total }))
    .filter((total) => total.picked !== total.packed);
}

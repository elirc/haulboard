import type { OrderDetail } from '@haulboard/contracts';
import { Injectable } from '@nestjs/common';
import type { Caller } from '../../platform/auth/auth-context';
import { ConflictError } from '../../platform/http/errors';
import { OutboxService } from '../../platform/outbox/outbox.service';
import { PrismaService, type Tx } from '../../platform/prisma/prisma.service';
import { ShipmentStatusService } from '../shipments/shipment-status.service';
import { OrdersService } from './orders.service';
import { StockService, type StockLine } from './stock.service';

/** The last step of an order in the warehouse: its packages go out of the door. */
@Injectable()
export class DispatchService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly orders: OrdersService,
    private readonly shipmentStatus: ShipmentStatusService,
    private readonly stock: StockService,
    private readonly outbox: OutboxService,
  ) {}

  /**
   * Takes the goods out of our stock. An order that has left already stays as it is. The
   * shipment does not change here: the pickup is for the carrier or the driver to report.
   */
  async dispatch(caller: Caller, id: string): Promise<OrderDetail> {
    await this.prisma.transaction(async (tx) => {
      const { status, reference, customerId } = await this.orders.lock(tx, caller, id);
      if (status === 'dispatched') return;
      if (status !== 'packed') {
        throw new ConflictError(
          `Only a packed order can leave. This one is ${status}`,
          'order_not_packed',
          { status },
        );
      }
      const { shipmentId } = await tx.package.findFirstOrThrow({
        where: { orderId: id },
        select: { shipmentId: true },
      });
      // Keeps the shipment locked, so nobody can cancel it while the goods leave.
      await this.shipmentStatus.assertCanLeave(tx, caller, shipmentId);

      const lines = await packedStock(tx, id);
      await this.stock.ship(tx, { caller, cause: { type: 'order', id }, lines });
      const dispatchedAt = new Date();
      await tx.order.update({ where: { id }, data: { status: 'dispatched', dispatchedAt } });
      await this.outbox.publish(tx, {
        type: 'order.dispatched',
        aggregate: { type: 'order', id },
        customerId,
        occurredAt: dispatchedAt,
        payload: { orderId: id, reference, shipmentIds: [shipmentId] },
      });
    });
    return this.orders.get(caller, id);
  }
}

/** The packages hold exactly what was picked, and the tasks know in which bins it is. */
async function packedStock(tx: Tx, orderId: string): Promise<StockLine[]> {
  const tasks = await tx.pickTask.findMany({ where: { orderId, pickedQuantity: { gt: 0 } } });
  return tasks.map(({ skuId, packingBinId, pickedQuantity }) => ({
    skuId,
    binId: packingBinId!,
    quantity: pickedQuantity!,
  }));
}

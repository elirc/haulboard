import type { DomainEvent, DomainEventPayloads } from '@haulboard/contracts';
import { Injectable, type OnModuleInit } from '@nestjs/common';
import { systemContext } from '../../platform/auth/auth-context';
import { EventConsumers, type EventConsumer } from '../../platform/outbox/event-consumers';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { DRIVER_EVENTS, driverReports } from './driver-reports';
import { ShipmentStatusService } from './shipment-status.service';

/** Moves shipments along when other modules report something. */
@Injectable()
export class ShipmentsConsumer implements EventConsumer, OnModuleInit {
  readonly name = 'shipments';
  readonly events = ['tracking.event_recorded', ...DRIVER_EVENTS] as const;

  constructor(
    private readonly consumers: EventConsumers,
    private readonly prisma: PrismaService,
    private readonly status: ShipmentStatusService,
  ) {}

  onModuleInit(): void {
    this.consumers.register(this);
  }

  async handle(event: DomainEvent): Promise<void> {
    if (event.type === 'tracking.event_recorded') await this.followCarrier(event);
    else await this.followDriver(event);
  }

  private async followCarrier(event: DomainEvent): Promise<void> {
    const payload = event.payload as DomainEventPayloads['tracking.event_recorded'];
    const { legId, carrierId, status, description, occurredAt } = payload;
    // Some events are only for the timeline.
    if (!legId || !status) return;

    await this.consumers.once(this.name, event, async (tx) => {
      await this.status.recordLegStatus(tx, systemContext('tracking'), {
        legId,
        status,
        source: `carrier:${carrierId}`,
        occurredAt: new Date(occurredAt),
        // Customers read it, so it is our sentence and not the carrier's code.
        reason: status === 'exception' ? description : null,
      });
    });
  }

  /**
   * A route has many shipments, and each one gets a transaction of its own. So `once` does
   * not fit here. When the event comes again after a failure halfway, `recordLegStatus`
   * ignores the shipments that already know.
   */
  private async followDriver(event: DomainEvent): Promise<void> {
    for (const report of driverReports(event)) {
      await this.prisma.transaction((tx) =>
        this.status.recordLegStatus(tx, systemContext('fleet'), report),
      );
    }
  }
}

import { Injectable } from '@nestjs/common';
import { OutboxService } from '../../platform/outbox/outbox.service';
import { PrismaService } from '../../platform/prisma/prisma.service';
import type { CarrierEvent } from '../carriers/carrier-adapter';
import { LegDirectoryService } from '../shipments/leg-directory.service';

/** `duplicate` is normal: carriers repeat themselves, and so do our jobs. */
export type RecordResult = 'recorded' | 'duplicate';

@Injectable()
export class TrackingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: OutboxService,
    private readonly legs: LegDirectoryService,
  ) {}

  /**
   * Stores one event of a carrier, however it reached us, and tells the other modules.
   * Safe to call again with the same event: the unique key decides, also when two jobs
   * bring it at the same moment. Order does not matter, see ADR 0006.
   *
   * Throws for a parcel that we do not know. A carrier can be faster than the job that
   * saves the tracking number, so try again a little later.
   */
  async record(
    carrierId: string,
    event: CarrierEvent,
    receivedAt = new Date(),
  ): Promise<RecordResult> {
    const { trackingNumber, status, description, city, region, occurredAt } = event;
    const leg = await this.legs.findByTrackingNumber(carrierId, trackingNumber);
    if (!leg) throw new Error(`No leg has the ${carrierId} tracking number ${trackingNumber}`);
    const { legId, shipmentId, customerId } = leg;

    return this.prisma.transaction(async (tx) => {
      const { count } = await tx.trackingEvent.createMany({
        data: [
          {
            shipmentId,
            legId,
            carrierId,
            eventKey: event.key,
            code: event.code,
            status,
            description,
            city,
            region,
            occurredAt,
            receivedAt,
          },
        ],
        skipDuplicates: true,
      });
      if (count === 0) return 'duplicate';

      await this.outbox.publish(tx, {
        type: 'tracking.event_recorded',
        aggregate: { type: 'shipment', id: shipmentId },
        customerId,
        occurredAt,
        payload: {
          shipmentId,
          legId,
          carrierId,
          status,
          description,
          location: [city, region].filter(Boolean).join(', ') || null,
          occurredAt: occurredAt.toISOString(),
          receivedAt: receivedAt.toISOString(),
        },
      });
      return 'recorded';
    });
  }
}

import { Injectable } from '@nestjs/common';
import { systemContext } from '../../../platform/auth/auth-context';
import { PrismaService } from '../../../platform/prisma/prisma.service';
import type { CarrierEvent } from '../../carriers/carrier-adapter';
import type { LegOfParcel } from '../../shipments/leg-directory.service';
import { ShipmentStatusService } from '../../shipments/shipment-status.service';
import { toEventRow } from '../tracking-event-row';

const CARRIER_ID = 'tidewater';

@Injectable()
export class TidewaterEventsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly status: ShipmentStatusService,
  ) {}

  /**
   * Stores what one poll found out about a leg, and moves the leg along. Safe to call again
   * with the same events, because an event that we have already is not new.
   *
   * Tidewater reports in batches, so the leg changes once for each poll: to the status of
   * the last new event. That happens right here. One `tracking.event_recorded` for every
   * event would send a large poll through the outbox a second time.
   */
  async applyTidewaterEvents(
    leg: LegOfParcel,
    events: CarrierEvent[],
    polledAt: Date,
  ): Promise<void> {
    await this.prisma.transaction(async (tx) => {
      const added = await tx.trackingEvent.createManyAndReturn({
        data: events.map((event) => toEventRow(CARRIER_ID, leg, event, polledAt)),
        skipDuplicates: true,
        select: { eventKey: true },
      });
      const newKeys = new Set(added.map(({ eventKey }) => eventKey));
      // Some events are only for the timeline.
      const last = events.findLast(({ key, status }) => status !== null && newKeys.has(key));
      if (!last?.status) return;

      await this.status.setLegStatus(tx, systemContext('tracking'), {
        legId: leg.legId,
        status: last.status,
        source: `carrier:${CARRIER_ID}`,
        occurredAt: polledAt,
        // Customers read it, so it is our sentence and not the carrier's code.
        reason: last.status === 'exception' ? last.description : null,
      });
    });
  }
}

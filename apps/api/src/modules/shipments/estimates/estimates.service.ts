import type { ShipmentStatus } from '@haulboard/contracts';
import type { Prisma, Shipment } from '@haulboard/db';
import { Injectable } from '@nestjs/common';
import { PrismaService, type Tx } from '../../../platform/prisma/prisma.service';
import { placeOf } from '../shipment-views';

const DAY_MS = 24 * 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;

/** Older shipments say little about how the lane runs today. */
const WINDOW_MS = 90 * DAY_MS;

/** One slow truck would decide a median of two or three. */
const MIN_SHIPMENTS = 5;

/** The steps between the booking and the delivery. In every other status we do not know. */
const ON_THE_WAY: ShipmentStatus[] = ['booked', 'picked_up', 'in_transit', 'out_for_delivery'];

/**
 * Says when a shipment will probably arrive, from what the last shipments on its lane took.
 * A lane is a region to a region, such as US-OR to US-CA.
 */
@Injectable()
export class EstimatesService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * The usual time from `status` to the delivery, counted from `since`. Null when the lane
   * has too little history. `shipment` still has the status from before. It is one lookup by
   * primary key, because the caller holds the lock on the shipment.
   */
  async estimate(
    tx: Tx,
    shipment: Pick<Shipment, 'origin' | 'destination' | 'serviceLevel' | 'status'>,
    status: ShipmentStatus,
    since: Date,
  ): Promise<Date | null> {
    if (!ON_THE_WAY.includes(status) || isBackOnTheWay(shipment.status, status)) return null;
    const lane = {
      origin: regionOf(shipment.origin),
      destination: regionOf(shipment.destination),
      serviceLevel: shipment.serviceLevel,
      status,
    };
    const usual = await tx.laneDuration.findUnique({
      where: { origin_destination_serviceLevel_status: lane },
      select: { minutes: true },
    });
    return usual && new Date(since.getTime() + usual.minutes * MINUTE_MS);
  }

  /**
   * Counts every lane again. The window is by creation, because `shipments` has an index for
   * that. Carriers skip steps, so a shipment counts only for the statuses that it had. One
   * that was reopened has two deliveries and does not count at all.
   */
  async recount(now = new Date()): Promise<void> {
    const from = new Date(now.getTime() - WINDOW_MS).toISOString();
    const at = now.toISOString();
    await this.prisma.client.$executeRaw`
      INSERT INTO lane_durations
        (origin, destination, service_level, status, minutes, shipments, counted_at)
      SELECT origin, destination, service_level, status,
        round(percentile_cont(0.5) WITHIN GROUP (ORDER BY minutes)), count(*), ${at}::timestamptz
      FROM (
        SELECT
          upper(s.origin ->> 'country') || '-' || upper(s.origin ->> 'region') AS origin,
          upper(s.destination ->> 'country') || '-' || upper(s.destination ->> 'region')
            AS destination,
          s.service_level,
          h.to_status AS status,
          extract(epoch FROM s.delivered_at - min(h.occurred_at)) / 60 AS minutes
        FROM shipments s
        JOIN shipment_status_history h ON h.shipment_id = s.id
        WHERE s.status = 'delivered'
          AND s.created_at >= ${from}::timestamptz
          AND h.to_status::text = ANY(${ON_THE_WAY}::text[])
          AND NOT EXISTS (
            SELECT 1 FROM shipment_status_history r
            WHERE r.shipment_id = s.id AND r.from_status = 'delivered'
          )
        GROUP BY s.id, h.to_status
      ) AS taken
      WHERE minutes >= 0
      GROUP BY origin, destination, service_level, status
      HAVING count(*) >= ${MIN_SHIPMENTS}
      ON CONFLICT (origin, destination, service_level, status) DO UPDATE
        SET minutes = excluded.minutes,
          shipments = excluded.shipments,
          counted_at = excluded.counted_at`;
    // Lanes that no longer have enough shipments. When this fails, the next night does it.
    await this.prisma.client.laneDuration.deleteMany({ where: { countedAt: { lt: now } } });
  }
}

/**
 * After a problem or a failed attempt, a part of the way is done already, and we do not know
 * how much. The median is for the whole way, so it would count that part twice.
 */
function isBackOnTheWay(before: ShipmentStatus, status: ShipmentStatus): boolean {
  return status === 'in_transit' && (before === 'exception' || before === 'out_for_delivery');
}

/** Has to give the same text as the SQL above. */
function regionOf(address: Prisma.JsonValue): string {
  const { country, region } = placeOf(address);
  return `${country}-${region}`.toUpperCase();
}

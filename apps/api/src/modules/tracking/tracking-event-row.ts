import type { Prisma } from '@haulboard/db';
import type { CarrierEvent } from '../carriers/carrier-adapter';
import type { LegOfParcel } from '../shipments/leg-directory.service';

/** One row in `tracking_events`, the same however the event reached us. */
export function toEventRow(
  carrierId: string,
  { legId, shipmentId }: LegOfParcel,
  event: CarrierEvent,
  receivedAt: Date,
): Prisma.TrackingEventCreateManyInput {
  const { key, code, status, description, city, region, occurredAt } = event;
  return {
    shipmentId,
    legId,
    carrierId,
    eventKey: key,
    code,
    status,
    description,
    city,
    region,
    occurredAt,
    receivedAt,
  };
}

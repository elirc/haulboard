import type { Address, ShipmentDetail, TrackedPlace, TrackedShipment } from '@haulboard/contracts';

/**
 * What a stranger may see. Every field is named, so that a new field of a shipment does not
 * become public by itself. Reasons stay out: people write names and phone numbers in them.
 */
export function toTrackedShipment(shipment: ShipmentDetail): TrackedShipment {
  return {
    reference: shipment.reference,
    status: shipment.status,
    statusOccurredAt: shipment.statusOccurredAt,
    from: toPlace(shipment.origin),
    to: toPlace(shipment.destination),
    promisedAt: shipment.promisedAt,
    estimatedAt: shipment.estimatedAt,
    deliveredAt: shipment.deliveredAt,
    steps: shipment.history.map(({ to, occurredAt }) => ({ status: to, occurredAt })),
  };
}

const toPlace = ({ city, region, country }: Address): TrackedPlace => ({ city, region, country });

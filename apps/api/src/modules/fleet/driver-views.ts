import type { DriverRoute, ProofOfDeliveryView } from '@haulboard/contracts';
import { formatDay } from './days';
import type { DriverRouteRow } from './driver-routes.service';
import type { ProofRow } from './proofs.service';

/** Drivers see where to go and what to bring. Not the customer, and not the price. */
export function toDriverRoute(row: DriverRouteRow): DriverRoute {
  const { id, code, name } = row.warehouse;
  return {
    id: row.id,
    name: row.name,
    day: formatDay(row.day),
    warehouse: { id, code, name },
    status: row.status,
    vehicle: row.assignment!.vehicle,
    startedAt: row.startedAt?.toISOString() ?? null,
    finishedAt: row.finishedAt?.toISOString() ?? null,
    stops: row.stops.map(({ leg, proof, ...stop }) => ({
      id: stop.id,
      position: stop.position,
      kind: stop.kind,
      status: stop.status,
      shipment: { reference: leg.shipment.reference, parcelCount: leg.parcelCount },
      cancelled: leg.status === 'cancelled',
      address: stop.kind === 'pickup' ? leg.origin : leg.destination,
      arrivedAt: stop.arrivedAt?.toISOString() ?? null,
      finishedAt: stop.finishedAt?.toISOString() ?? null,
      failureReason: stop.failureReason,
      recipientName: proof?.recipientName ?? null,
    })),
  };
}

export function toProof(shipmentId: string, row: ProofRow): ProofOfDeliveryView {
  const url = `/api/shipments/${shipmentId}/proofs/${row.id}`;
  return {
    id: row.id,
    recipientName: row.recipientName,
    deliveredAt: (row.stop.finishedAt ?? row.createdAt).toISOString(),
    photoUrl: row.photoKey && `${url}/photo`,
    signatureUrl: row.signatureKey && `${url}/signature`,
  };
}

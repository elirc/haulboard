import type { Address } from './common';
import type { ShipmentStatus, StatusSource } from './shipment-status';
import type { ServiceLevel } from './shipments';

export type StopKind = 'pickup' | 'delivery';

/** A place without names or phone numbers. Events are kept and passed on, so they carry no more. */
export type EventPlace = Pick<Address, 'city' | 'region' | 'postalCode' | 'country'>;

/** Payloads of every domain event. See docs/event-catalogue.md. */
export interface DomainEventPayloads {
  'shipment.created': { reference: string; origin: EventPlace; destination: EventPlace };
  'shipment.booked': { reference: string; legIds: string[]; serviceLevel: ServiceLevel };
  'shipment.status_changed': {
    reference: string;
    from: ShipmentStatus;
    to: ShipmentStatus;
    occurredAt: string;
    source: StatusSource;
  };
  'shipment.delivered': {
    reference: string;
    deliveredAt: string;
    legIds: string[];
    promisedDate: string | null;
    /**
     * A dispatcher had reopened the shipment, so this is a real second delivery and not a
     * copy of the first event. Missing in events from before August 17.
     */
    deliveredBefore?: boolean;
  };
  'shipment.exception': { reference: string; reason: string; legId: string | null };
  'shipment.cancelled': {
    reference: string;
    reason: string | null;
    cancelledBy: 'customer' | 'staff' | 'system';
  };
  /** A dispatcher put new legs in the place of the old ones. `legIds` are the new ones. */
  'shipment.legs_changed': { reference: string; legIds: string[] };
  'label.ready': { shipmentId: string; legId: string; trackingNumber: string };
  'label.failed': {
    shipmentId: string;
    legId: string;
    operation: 'buy' | 'void';
    reason: string;
  };
  'tracking.event_recorded': {
    shipmentId: string;
    legId: string | null;
    carrierId: string;
    /** Our status, or null when the carrier's code does not map to one. */
    status: ShipmentStatus | null;
    /** A sentence for the customer, or null when we do not know the code. */
    description: string | null;
    location: string | null;
    occurredAt: string;
    receivedAt: string;
  };
  'route.started': {
    routeId: string;
    startedAt: string;
    stops: { stopId: string; legId: string; kind: StopKind }[];
  };
  'stop.completed': {
    stopId: string;
    legId: string;
    kind: StopKind;
    completedAt: string;
    podId: string | null;
  };
  'stop.failed': {
    stopId: string;
    legId: string;
    kind: StopKind;
    failedAt: string;
    reason: string;
  };
  'receipt.completed': {
    receiptId: string;
    reference: string;
    warehouseId: string;
    /** Items whose count is not what was announced. */
    discrepancies: number;
  };
  'order.packed': { orderId: string; reference: string; packageIds: string[] };
  'order.dispatched': { orderId: string; reference: string; shipmentIds: string[] };
  'stock.low': { skuId: string; available: number; threshold: number };
  'invoice.issued': { invoiceId: string; number: string; totalCents: number; dueDate: string };
  'invoice.paid': { invoiceId: string; number: string; paidAt: string };
  'webhook.dead_lettered': { deliveryId: string; subscriptionId: string; lastError: string };
}

export type DomainEventType = keyof DomainEventPayloads;

export interface DomainEvent<T extends DomainEventType = DomainEventType> {
  id: string;
  /** For the outside world, which never sees `id`. */
  publicId: string;
  type: T;
  version: number;
  occurredAt: string;
  customerId: string | null;
  aggregate: { type: string; id: string };
  correlationId: string | null;
  payload: DomainEventPayloads[T];
}

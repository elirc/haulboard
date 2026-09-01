import type { Address } from './common';
import type { ShipmentStatus, StatusSource } from './shipment-status';

/**
 * `POST /api/shipments/:id/tracking-link`. Anybody who has the address can open it, until
 * 90 days after the shipment was delivered or cancelled.
 */
export interface TrackingLink {
  url: string;
  createdAt: string;
}

/** `GET /api/shipments/:id/tracking-link`. Null when nobody has made one, or it is off. */
export interface TrackingLinkState {
  link: TrackingLink | null;
}

export type TrackedPlace = Pick<Address, 'city' | 'region' | 'country'>;

/**
 * `GET /public/track/:token`. A stranger may read this. So it has cities and no addresses,
 * and leaves out names, the customer's own reference and every text that somebody typed.
 */
export interface TrackedShipment {
  reference: string;
  status: ShipmentStatus;
  statusOccurredAt: string;
  from: TrackedPlace;
  to: TrackedPlace;
  promisedAt: string | null;
  estimatedAt: string | null;
  deliveredAt: string | null;
  /** Every status so far, oldest first. */
  steps: { status: ShipmentStatus; occurredAt: string }[];
}

/**
 * `GET /api/shipments/:id/timeline`, oldest first. One thing that happened: a new status, a
 * scan of a carrier, or a scan that gave the shipment its new status.
 */
export interface TimelineEntry {
  /** Unique within one timeline. */
  id: string;
  /** Null for a scan that did not change the status of the shipment. */
  status: ShipmentStatus | null;
  /** The reason for the new status, or what the scan says. */
  text: string | null;
  /** Where the goods were scanned, such as `Denver, CO`. */
  place: string | null;
  source: StatusSource;
  /** When it happened. */
  occurredAt: string;
  /** When we heard about it. */
  recordedAt: string;
}

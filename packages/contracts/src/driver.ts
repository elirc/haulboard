import { z } from 'zod';
import type { Address } from './common';
import type { StopKind } from './events';
import type { RouteStatus, StopStatus } from './fleet';
import type { WarehouseRef } from './warehouses';

/**
 * When the driver did it, by the clock of the phone. A report can arrive much later when
 * there was no connection. Left out, it is the time of the request.
 */
const occurredAt = z.iso.datetime({ offset: true }).optional();

/** `POST /api/driver/stops/:id/arrive`. The body can be left out. */
export const arriveAtStopSchema = z.object({ occurredAt }).default({});
export type ArriveAtStopInput = z.output<typeof arriveAtStopSchema>;

/** The files of a proof of delivery: JPEG or PNG. */
export const PROOF_FILES = ['photo', 'signature'] as const;
export type ProofFile = (typeof PROOF_FILES)[number];
export const MAX_PROOF_FILE_BYTES = 5 * 1024 * 1024;

/**
 * `POST /api/driver/stops/:id/complete`, as `multipart/form-data` with the files `photo`
 * and `signature`. A delivery needs a name and at least one of the files, a pickup needs
 * nothing. Completing a stop again changes nothing.
 */
export const completeStopSchema = z
  .object({ occurredAt, recipientName: z.string().trim().min(1).max(120).optional() })
  .default({});
export type CompleteStopInput = z.output<typeof completeStopSchema>;

/** `POST /api/driver/stops/:id/fail` */
export const failStopSchema = z.object({
  occurredAt,
  /** A sentence. The customer reads it word for word. */
  reason: z.string().trim().min(3).max(300),
});
export type FailStopInput = z.output<typeof failStopSchema>;

/** `GET /api/driver/routes`: what the driver has to do today, and what is still open. */
export interface DriverDay {
  /** The one to work on first. */
  routes: DriverRoute[];
}

/** A route as its driver sees it. The answer to every step is the whole route. */
export interface DriverRoute {
  id: string;
  name: string;
  day: string;
  warehouse: WarehouseRef;
  /** A draft can still change, and has not started. */
  status: RouteStatus;
  vehicle: { id: string; code: string };
  startedAt: string | null;
  finishedAt: string | null;
  /** In driving order. */
  stops: DriverStop[];
}

export interface DriverStop {
  id: string;
  /** Counts from 1. */
  position: number;
  kind: StopKind;
  status: StopStatus;
  shipment: { reference: string; parcelCount: number };
  /** Somebody cancelled the shipment after the route was planned. */
  cancelled: boolean;
  address: Address;
  arrivedAt: string | null;
  finishedAt: string | null;
  failureReason: string | null;
  recipientName: string | null;
}

/** `GET /api/shipments/:id/proofs`, for everybody who may see the shipment. */
export interface ProofOfDeliveryView {
  id: string;
  recipientName: string;
  deliveredAt: string;
  /** Addresses of the pictures, null when there is none. */
  photoUrl: string | null;
  signatureUrl: string | null;
}

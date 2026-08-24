import { z } from 'zod';
import { pageQuerySchema } from './common';
import type { CustomerRef } from './customers';
import type { ShipmentStatus, StatusSource } from './shipment-status';

/**
 * How an exception ended. `resumed`: a dispatcher solved the problem. `moved_on`: a carrier
 * or driver reported the next step. `cancelled`: with the whole shipment.
 */
export const EXCEPTION_RESOLUTIONS = ['resumed', 'moved_on', 'cancelled'] as const;
export type ExceptionResolution = (typeof EXCEPTION_RESOLUTIONS)[number];

export const EXCEPTION_STATES = ['open', 'resolved'] as const;
export type ExceptionState = (typeof EXCEPTION_STATES)[number];

/**
 * `GET /api/exceptions`, for dispatchers. Open ones come in the order they have waited, the
 * longest first. Resolved ones come newest first.
 */
export const listExceptionsQuerySchema = pageQuerySchema.extend({
  state: z.enum(EXCEPTION_STATES).default('open'),
  /** `me`, or `nobody` for the ones that still need somebody. */
  assignee: z.enum(['me', 'nobody']).optional(),
  shipmentId: z.uuid().optional(),
});
export type ListExceptionsQuery = z.output<typeof listExceptionsQuerySchema>;

/**
 * `POST /api/shipments/:id/exceptions`. Reports a problem with a shipment that is on its way,
 * and reopens one that was delivered. The customer reads the reason.
 */
export const reportProblemSchema = z.object({ reason: z.string().trim().min(1).max(500) });
export type ReportProblemInput = z.infer<typeof reportProblemSchema>;

/** `PUT /api/exceptions/:id/assignee`. */
export const assignExceptionSchema = z.object({
  /** Null gives it back to everybody. */
  assigneeId: z.uuid().nullable(),
  /** Who had it when you decided. When that has changed, nothing happens. */
  previousId: z.uuid().nullable(),
});
export type AssignExceptionInput = z.infer<typeof assignExceptionSchema>;

/** `POST /api/exceptions/:id/notes`. Only our staff can read them. */
export const exceptionNoteSchema = z.object({ text: z.string().trim().min(1).max(1000) });
export type ExceptionNoteInput = z.infer<typeof exceptionNoteSchema>;

export interface PersonRef {
  id: string;
  name: string;
}

/** One time that a shipment needed a person. A shipment has at most one that is open. */
export interface ExceptionSummary {
  id: string;
  shipment: { id: string; reference: string; status: ShipmentStatus };
  customer: CustomerRef;
  reason: string | null;
  source: StatusSource;
  /** Whose part of the journey it is, and the number to ask them about. */
  carrier: { id: string; name: string } | null;
  trackingNumber: string | null;
  /** When it went wrong. */
  occurredAt: string;
  /** When we heard about it. The queue counts from here. */
  createdAt: string;
  assignee: PersonRef | null;
  resolvedAt: string | null;
  resolution: ExceptionResolution | null;
}

/** `GET /api/exceptions/:id`, and the answer to every change. */
export interface ExceptionDetail extends ExceptionSummary {
  /** Null while it is open, and when a report of a carrier or driver ended it. */
  resolvedBy: PersonRef | null;
  /** What the shipment becomes with `resume`. Null once it is resolved. */
  resumesTo: ShipmentStatus | null;
  /** Oldest first. */
  notes: ExceptionNoteView[];
}

export interface ExceptionNoteView {
  id: string;
  author: PersonRef;
  text: string;
  createdAt: string;
}

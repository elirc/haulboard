import { z } from 'zod';
import { pageQuerySchema, type Address } from './common';
import type { CustomerRef } from './customers';
import type { StopKind } from './events';
import type { ShipmentStatus } from './shipment-status';
import type { WarehouseRef } from './warehouses';

/** The carrier of a leg that our own drivers move. */
export const OWN_FLEET = 'own_fleet';

export const ROUTE_STATUSES = ['draft', 'started', 'finished'] as const;
export type RouteStatus = (typeof ROUTE_STATUSES)[number];

export const STOP_KINDS = ['pickup', 'delivery'] as const satisfies readonly StopKind[];

export const STOP_STATUSES = ['planned', 'arrived', 'completed', 'failed'] as const;
export type StopStatus = (typeof STOP_STATUSES)[number];

/** Something is still to be done there. */
export const isOpenStop = (status: StopStatus): boolean =>
  status === 'planned' || status === 'arrived';

export const MAX_ROUTE_STOPS = 100;

/** Ids are compared with each other here, and PostgreSQL returns them in lower case. */
const id = z.uuid().toLowerCase();

/** `2026-07-15`, in the time zone of the warehouse. */
const day = z.iso.date();

/** The version of the route that the person was looking at. */
const version = z.number().int().min(1);

/** `POST /api/vehicles` */
export const createVehicleSchema = z.object({
  /** What is painted on the door: `VAN-07`. */
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9][A-Z0-9-]{0,19}$/, 'Use letters, digits and dashes, 20 at most'),
  licensePlate: z.string().trim().toUpperCase().min(2).max(12),
});
export type CreateVehicleInput = z.infer<typeof createVehicleSchema>;

export interface VehicleView {
  id: string;
  code: string;
  licensePlate: string;
  createdAt: string;
}

/** `POST /api/drivers`. The user has to have the role `driver` already. */
export const createDriverSchema = z.object({
  userId: id,
  phone: z.string().trim().min(5).max(30),
});
export type CreateDriverInput = z.infer<typeof createDriverSchema>;

export interface DriverView {
  id: string;
  userId: string;
  name: string;
  phone: string;
  /** False when the user is disabled or has another role now. Such a driver gets no routes. */
  active: boolean;
  createdAt: string;
}

/** `POST /api/routes`. Starts as a draft without stops. */
export const createRouteSchema = z.object({
  day,
  warehouseId: id,
  /** What the dispatcher calls it: "North, morning". */
  name: z.string().trim().min(1).max(60),
});
export type CreateRouteInput = z.infer<typeof createRouteSchema>;

/** `GET /api/routes`. Routes are planned and driven by the day, so the day is required. */
export const listRoutesQuerySchema = pageQuerySchema.extend({
  day,
  warehouseId: id.optional(),
  status: z.enum(ROUTE_STATUSES).optional(),
});
export type ListRoutesQuery = z.output<typeof listRoutesQuerySchema>;

/**
 * `PUT /api/routes/:id/stops`. The whole list, in driving order: what is left out comes
 * off the route.
 *
 * Every leg on a route has a delivery. It also has a pickup, earlier on the same route,
 * unless the driver loads the goods at the warehouse before starting.
 */
export const setRouteStopsSchema = z.object({
  version,
  stops: z
    .array(z.object({ legId: id, kind: z.enum(STOP_KINDS) }))
    .max(MAX_ROUTE_STOPS)
    .superRefine((stops, context) => {
      stops.forEach(({ legId, kind }, index) => {
        const refuse = (message: string) =>
          context.addIssue({ code: 'custom', path: [index], message });
        const first = stops.findIndex((stop) => stop.legId === legId && stop.kind === kind);
        if (first < index) refuse(`The same ${kind} is already stop ${first + 1}`);
        if (kind === 'pickup') {
          const delivery = stops.findIndex(
            (stop) => stop.legId === legId && stop.kind === 'delivery',
          );
          if (delivery === -1) refuse('Add the delivery of these goods to the same route');
          else if (delivery < index) refuse('Goods have to be picked up before they are delivered');
        }
      });
    }),
});
export type SetRouteStopsInput = z.infer<typeof setRouteStopsSchema>;

/** `PUT /api/routes/:id/assignment`. Null takes the driver and the vehicle off the route. */
export const assignRouteSchema = z.object({
  version,
  assignment: z.object({ driverId: id, vehicleId: id }).nullable(),
});
export type AssignRouteInput = z.infer<typeof assignRouteSchema>;

/** `POST /api/routes/:id/start` */
export const startRouteSchema = z.object({ version });
export type StartRouteInput = z.infer<typeof startRouteSchema>;

export interface RouteSummary {
  id: string;
  name: string;
  /** `2026-07-15`, in the time zone of the warehouse. */
  day: string;
  warehouse: WarehouseRef;
  status: RouteStatus;
  /** Send it back with every change. It is refused when somebody else was faster. */
  version: number;
  driver: { id: string; name: string } | null;
  vehicle: { id: string; code: string } | null;
  stopCount: number;
  startedAt: string | null;
  finishedAt: string | null;
  createdAt: string;
}

/** `GET /api/routes/:id`, and the answer to every change. */
export interface RouteDetail extends RouteSummary {
  /** In driving order. */
  stops: RouteStopView[];
}

export interface RouteStopView {
  id: string;
  /** Counts from 1. */
  position: number;
  kind: StopKind;
  status: StopStatus;
  arrivedAt: string | null;
  finishedAt: string | null;
  failureReason: string | null;
  leg: { id: string; status: ShipmentStatus };
  shipment: { id: string; reference: string };
  customer: CustomerRef;
  /** Where to go: the start of the leg for a pickup, its end for a delivery. */
  address: Address;
}

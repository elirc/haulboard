import type { DomainEvent, DomainEventPayloads, DomainEventType } from '@haulboard/contracts';
import type { LegReport } from './leg-rules';

export const DRIVER_EVENTS = [
  'route.started',
  'stop.completed',
  'stop.failed',
] as const satisfies readonly DomainEventType[];

export type DriverReport = LegReport & { legId: string; reason?: string };

/** What the work of a driver means for the legs on the route. */
export function driverReports({ type, payload }: DomainEvent): DriverReport[] {
  const source = 'driver';
  switch (type) {
    case 'route.started': {
      const { startedAt, stops } = payload as DomainEventPayloads['route.started'];
      const toPickUp = new Set(
        stops.filter(({ kind }) => kind === 'pickup').map(({ legId }) => legId),
      );
      // Goods without a pickup on the way were loaded at the warehouse. They are moving now.
      return stops
        .filter(({ legId }) => !toPickUp.has(legId))
        .map(({ legId }) => ({
          legId,
          status: 'out_for_delivery',
          occurredAt: new Date(startedAt),
          source,
        }));
    }
    case 'stop.completed': {
      const { legId, kind, completedAt } = payload as DomainEventPayloads['stop.completed'];
      const status = kind === 'pickup' ? 'picked_up' : 'delivered';
      return [{ legId, status, occurredAt: new Date(completedAt), source }];
    }
    case 'stop.failed': {
      const { legId, failedAt, reason } = payload as DomainEventPayloads['stop.failed'];
      return [{ legId, status: 'exception', occurredAt: new Date(failedAt), source, reason }];
    }
    default:
      return [];
  }
}

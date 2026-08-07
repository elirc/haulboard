import { isOpenStop, type DriverRoute, type DriverStop } from '@haulboard/contracts';
import type { BadgeTone } from '../../components';
import type { Route, Stop } from './driver-day';

export const isDone = ({ status }: DriverStop): boolean => !isOpenStop(status);

export const parcelsOf = ({ shipment: { parcelCount } }: DriverStop): string =>
  parcelCount === 1 ? '1 parcel' : `${parcelCount} parcels`;

const BADGES: Record<DriverStop['status'], { text: string; tone: BadgeTone }> = {
  planned: { text: 'To do', tone: 'neutral' },
  arrived: { text: 'Arrived', tone: 'active' },
  completed: { text: 'Done', tone: 'good' },
  failed: { text: 'Not done', tone: 'warn' },
};

export function badgeOf(stop: Stop): { text: string; tone: BadgeTone } {
  if (stop.isWaiting) return { text: 'Not sent yet', tone: 'warn' };
  if (stop.cancelled && !isDone(stop)) return { text: 'Cancelled', tone: 'muted' };
  return BADGES[stop.status];
}

/** Where the goods of a delivery come from. Nothing when they were loaded at the warehouse. */
export function pickupOf({ stops }: DriverRoute, stop: DriverStop): DriverStop | undefined {
  if (stop.kind === 'pickup') return undefined;
  const { reference } = stop.shipment;
  return stops.find(({ kind, shipment }) => kind === 'pickup' && shipment.reference === reference);
}

/** Why the driver cannot do anything here yet. The API has the last word. */
export function whyWait(route: Route, stop: Stop): string | null {
  if (route.status === 'draft') return 'This route has not started yet. Your dispatcher starts it.';
  const pickup = pickupOf(route, stop);
  return pickup && !isDone(pickup)
    ? `Pick up these goods first, at stop ${pickup.position}.`
    : null;
}

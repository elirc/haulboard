import { isOpenStop, type DriverRoute, type DriverStop } from '@haulboard/contracts';
import type { BadgeTone } from '../../components';

export const isDone = ({ status }: DriverStop): boolean => !isOpenStop(status);

export const parcelsOf = ({ shipment: { parcelCount } }: DriverStop): string =>
  parcelCount === 1 ? '1 parcel' : `${parcelCount} parcels`;

const BADGES: Record<DriverStop['status'], { text: string; tone: BadgeTone }> = {
  planned: { text: 'To do', tone: 'neutral' },
  arrived: { text: 'Arrived', tone: 'active' },
  completed: { text: 'Done', tone: 'good' },
  failed: { text: 'Not done', tone: 'warn' },
};

export const badgeOf = (stop: DriverStop) =>
  stop.cancelled && !isDone(stop)
    ? { text: 'Cancelled', tone: 'muted' as const }
    : BADGES[stop.status];

/** Why the driver cannot do anything here yet. The API has the last word. */
export function whyWait(route: DriverRoute, stop: DriverStop): string | null {
  if (route.status === 'draft') return 'This route has not started yet. Your dispatcher starts it.';
  const pickup = route.stops.find(
    ({ kind, shipment }) => kind === 'pickup' && shipment.reference === stop.shipment.reference,
  );
  if (stop.kind === 'delivery' && pickup && !isDone(pickup)) {
    return `Pick up these goods first, at stop ${pickup.position}.`;
  }
  return null;
}

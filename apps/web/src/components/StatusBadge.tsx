import type { ShipmentStatus } from '@haulboard/contracts';
import { Badge, type BadgeTone } from './Badge';

const STATUS: Record<ShipmentStatus, { label: string; tone: BadgeTone }> = {
  created: { label: 'Created', tone: 'neutral' },
  booked: { label: 'Booked', tone: 'neutral' },
  picked_up: { label: 'Picked up', tone: 'active' },
  in_transit: { label: 'In transit', tone: 'active' },
  out_for_delivery: { label: 'Out for delivery', tone: 'active' },
  delivered: { label: 'Delivered', tone: 'good' },
  exception: { label: 'Exception', tone: 'bad' },
  cancelled: { label: 'Cancelled', tone: 'muted' },
};

/** The words we show for each status, for filters and sentences. */
export function shipmentStatusLabel(status: ShipmentStatus): string {
  return STATUS[status].label;
}

/** The status of a shipment or a leg. For anything else, use Badge. */
export function StatusBadge({ status }: { status: ShipmentStatus }) {
  const { label, tone } = STATUS[status];
  return <Badge tone={tone}>{label}</Badge>;
}

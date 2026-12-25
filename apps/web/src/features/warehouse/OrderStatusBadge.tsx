import type { OrderStatus } from '@haulboard/contracts';
import { Badge, type BadgeTone } from '../../components';

const ORDER_STATUS: Record<OrderStatus, { label: string; tone: BadgeTone }> = {
  new: { label: 'New', tone: 'neutral' },
  allocated: { label: 'Ready to pick', tone: 'neutral' },
  picking: { label: 'Picking', tone: 'active' },
  picked: { label: 'Ready to pack', tone: 'active' },
  packed: { label: 'Packed', tone: 'active' },
  dispatched: { label: 'Dispatched', tone: 'good' },
  cancelled: { label: 'Cancelled', tone: 'muted' },
};

export function OrderStatusBadge({ status }: { status: OrderStatus }) {
  const { label, tone } = ORDER_STATUS[status];
  return <Badge tone={tone}>{label}</Badge>;
}

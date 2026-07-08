import type { CustomerStatus } from '@haulboard/contracts';
import { Badge, type BadgeTone } from '../../components';

export const CUSTOMER_STATUS: Record<CustomerStatus, { label: string; tone: BadgeTone }> = {
  active: { label: 'Active', tone: 'good' },
  suspended: { label: 'Suspended', tone: 'warn' },
  closed: { label: 'Closed', tone: 'muted' },
};

export function CustomerStatusBadge({ status }: { status: CustomerStatus }) {
  const { label, tone } = CUSTOMER_STATUS[status];
  return <Badge tone={tone}>{label}</Badge>;
}

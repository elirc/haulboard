import type { ReceiptStatus } from '@haulboard/contracts';
import { Badge, type BadgeTone } from '../../components';

export const RECEIPT_STATUS: Record<ReceiptStatus, { label: string; tone: BadgeTone }> = {
  expected: { label: 'Expected', tone: 'neutral' },
  arrived: { label: 'Arrived', tone: 'active' },
  counting: { label: 'Counting', tone: 'active' },
  completed: { label: 'Completed', tone: 'good' },
};

export function ReceiptStatusBadge({ status }: { status: ReceiptStatus }) {
  const { label, tone } = RECEIPT_STATUS[status];
  return <Badge tone={tone}>{label}</Badge>;
}

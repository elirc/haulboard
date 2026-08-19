import type { InvoiceStatus } from '@haulboard/contracts';
import { Badge, type BadgeTone } from '../../components';

/** An invoice that is paid in part is still open, or overdue. */
export const INVOICE_STATUS: Record<InvoiceStatus, { label: string; tone: BadgeTone }> = {
  issued: { label: 'Open', tone: 'neutral' },
  overdue: { label: 'Overdue', tone: 'bad' },
  paid: { label: 'Paid', tone: 'good' },
};

export function InvoiceStatusBadge({ status }: { status: InvoiceStatus }) {
  const { label, tone } = INVOICE_STATUS[status];
  return <Badge tone={tone}>{label}</Badge>;
}

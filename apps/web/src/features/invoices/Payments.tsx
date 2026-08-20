import type { InvoiceView, PaymentStatus, PaymentView } from '@haulboard/contracts';
import { useState } from 'react';
import { usePagedList } from '../../api/paged-list';
import {
  Badge,
  DateTime,
  EmptyState,
  ErrorState,
  Loading,
  Pager,
  Table,
  type BadgeTone,
  type Column,
} from '../../components';
import { formatMoney } from '../../format';
import { payableCents, pollDelay } from './amounts';
import styles from './InvoicePage.module.css';

const PAYMENT_STATUS: Record<PaymentStatus, { label: string; tone: BadgeTone }> = {
  pending: { label: 'Processing', tone: 'active' },
  succeeded: { label: 'Paid', tone: 'good' },
  failed: { label: 'Failed', tone: 'bad' },
};

interface PaymentsProps {
  invoice: InvoiceView;
  /** For `pollDelay`. */
  watchedSince: number;
}

/** Every try to pay this invoice. Looks again while one of them is under way. */
export function Payments({ invoice, watchedSince }: PaymentsProps) {
  const [page, setPage] = useState(1);
  const list = usePagedList<PaymentView>(
    `/api/invoices/${invoice.id}/payments`,
    { page },
    {
      pollEvery: (payments) =>
        payments.some(({ status }) => status === 'pending') && pollDelay(watchedSince),
    },
  );
  if (list.isPending) return <Loading />;
  if (list.error) return <ErrorState error={list.error} onRetry={list.retry} />;

  const money = (cents: number) => formatMoney(cents, invoice.currency);
  const columns: Column<PaymentView>[] = [
    { header: 'Date', cell: ({ createdAt }) => <DateTime value={createdAt} dateOnly /> },
    { header: 'Status', cell: (payment) => <PaymentStatusCell payment={payment} /> },
    { header: 'Amount', cell: ({ amountCents }) => money(amountCents), align: 'end' },
  ];
  const latest = page === 1 ? list.items[0] : undefined;
  return (
    <>
      {/* Always here, because screen readers only notice a change inside it. */}
      <div role="status" className={styles.message}>
        {latest?.status === 'pending' && (
          <p>
            The payment of {money(latest.amountCents)} is being processed. There is no need to pay
            it again.
          </p>
        )}
        {latest?.status === 'failed' && payableCents(invoice) > 0 && (
          <p className={styles.failed}>
            The payment of {money(latest.amountCents)} failed: {latest.failureReason}. Nothing was
            taken.
          </p>
        )}
      </div>
      <Table
        caption="Payments"
        columns={columns}
        rows={list.items}
        rowKey={(payment) => payment.id}
        empty={<EmptyState title="No payments yet" />}
      />
      <Pager {...list} label="payments" onPage={setPage} />
    </>
  );
}

function PaymentStatusCell({ payment: { status, failureReason } }: { payment: PaymentView }) {
  const { label, tone } = PAYMENT_STATUS[status];
  return (
    <>
      <Badge tone={tone}>{label}</Badge> {failureReason}
    </>
  );
}

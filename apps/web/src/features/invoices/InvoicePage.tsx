import type { InvoiceLineView, InvoiceView } from '@haulboard/contracts';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useLocation, useParams } from 'react-router';
import { api } from '../../api/client';
import { usePagedList } from '../../api/paged-list';
import {
  Button,
  ButtonLink,
  Card,
  DateTime,
  EmptyState,
  ErrorState,
  Facts,
  Loading,
  PageHeader,
  Pager,
  Table,
  type Column,
} from '../../components';
import { formatDay, formatMoney } from '../../format';
import { useCurrentUser } from '../../session/session';
import { openCents, payableCents, pollDelay } from './amounts';
import styles from './InvoicePage.module.css';
import type { FromInvoiceList } from './InvoicesPage';
import { InvoiceStatusBadge } from './InvoiceStatusBadge';
import { PayDialog } from './PayDialog';
import { Payments } from './Payments';

export function InvoicePage() {
  const id = useParams().id!;
  const { role } = useCurrentUser();
  const [paying, setPaying] = useState(false);
  // Of the next payment. It belongs to the page and not to a click: after a lost answer there
  // may be a payment with this key, and then the API does not make a second one.
  const [paymentKey, setPaymentKey] = useState<string>(() => crypto.randomUUID());
  const [watchedSince, setWatchedSince] = useState(() => Date.now());
  const from = useLocation().state as FromInvoiceList | null;
  const back = { to: `/invoices${from?.search ?? ''}`, label: 'Invoices' };

  const query = useQuery({
    queryKey: ['/api/invoices', id],
    queryFn: ({ signal }) => api.get<InvoiceView>(`/api/invoices/${id}`, { signal }),
    refetchInterval: ({ state }) => (state.data?.pendingCents ? pollDelay(watchedSince) : false),
  });
  const invoice = query.data;

  function afterTry(keyIsUsed: boolean) {
    setWatchedSince(Date.now());
    if (keyIsUsed) setPaymentKey(crypto.randomUUID());
  }

  if (!invoice) {
    return (
      <>
        <PageHeader title="Invoice" back={back} />
        {query.isPending ? (
          <Loading />
        ) : (
          <ErrorState error={query.error} onRetry={() => query.refetch()} />
        )}
      </>
    );
  }

  return (
    <>
      <PageHeader
        title={invoice.number}
        back={back}
        actions={
          <>
            <ButtonLink to={`/api/invoices/${id}/lines.csv`} reloadDocument download>
              Download CSV
            </ButtonLink>
            {role === 'customer' && payableCents(invoice) > 0 && (
              <Button variant="primary" onClick={() => setPaying(true)}>
                Pay
              </Button>
            )}
          </>
        }
      >
        <InvoiceStatusBadge status={invoice.status} />{' '}
        {invoice.paidAt ? (
          <>
            on <DateTime value={invoice.paidAt} dateOnly />
          </>
        ) : (
          `due ${formatDay(invoice.dueDate)}`
        )}
      </PageHeader>
      <Card title="Details">
        <Facts items={detailsOf(invoice)} />
      </Card>
      <h2 className={styles.heading}>Payments</h2>
      <Payments invoice={invoice} watchedSince={watchedSince} />
      <h2 className={styles.heading}>Lines</h2>
      <Lines invoice={invoice} />

      {paying && (
        <PayDialog
          invoice={invoice}
          paymentKey={paymentKey}
          onTried={afterTry}
          onClose={() => setPaying(false)}
        />
      )}
    </>
  );
}

function detailsOf(invoice: InvoiceView) {
  const money = (cents: number) => formatMoney(cents, invoice.currency);
  return {
    'Billed to': invoice.billedTo.name,
    'Sent to': invoice.billedTo.email,
    Issued: <DateTime value={invoice.issuedAt} dateOnly />,
    Total: money(invoice.totalCents),
    Paid: money(invoice.paidCents),
    ...(invoice.pendingCents > 0 && { 'Being processed': money(invoice.pendingCents) }),
    'Still open': money(openCents(invoice)),
  };
}

const lineColumns: Column<InvoiceLineView>[] = [
  {
    header: 'Shipment',
    cell: ({ shipment }) =>
      shipment ? <Link to={`/shipments/${shipment.id}`}>{shipment.reference}</Link> : 'None',
  },
  {
    header: 'Customer reference',
    cell: ({ shipment }) => shipment?.customerRef ?? '–',
    wideOnly: true,
  },
  { header: 'Date', cell: (line) => <DateTime value={line.incurredAt} dateOnly />, wideOnly: true },
  { header: 'Description', cell: (line) => line.description },
];

function Lines({ invoice: { id, currency } }: { invoice: InvoiceView }) {
  const [page, setPage] = useState(1);
  const list = usePagedList<InvoiceLineView>(`/api/invoices/${id}/lines`, { page });
  if (list.isPending) return <Loading />;
  if (list.error) return <ErrorState error={list.error} onRetry={list.retry} />;
  return (
    <>
      <Table
        caption="Lines"
        columns={[
          ...lineColumns,
          {
            header: 'Amount',
            cell: (line) => formatMoney(line.amountCents, currency),
            align: 'end',
          },
        ]}
        rows={list.items}
        rowKey={(line) => line.chargeId}
        empty={<EmptyState title="No lines" />}
      />
      <Pager {...list} label="lines" onPage={setPage} />
    </>
  );
}

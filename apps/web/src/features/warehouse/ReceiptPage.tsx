import type { ReceiptDetail, ReceiptLine } from '@haulboard/contracts';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useLocation, useParams } from 'react-router';
import { api } from '../../api/client';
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
  Table,
  type Column,
} from '../../components';
import { formatChange, formatCount, formatDay } from '../../format';
import { mayOpen } from '../../session/RequireRole';
import { useCurrentUser } from '../../session/session';
import { AddItemDialog } from './AddItemDialog';
import { CompleteDialog } from './CompleteDialog';
import { CountForm } from './CountForm';
import { DockDialog } from './DockDialog';
import { ReceiptStatusBadge } from './ReceiptStatusBadge';
import type { FromReceiptList } from './ReceiptsPage';

export function ReceiptPage() {
  const id = useParams().id!;
  const { role } = useCurrentUser();
  const [dialog, setDialog] = useState<'dock' | 'item' | 'complete' | null>(null);
  const close = () => setDialog(null);
  const from = useLocation().state as FromReceiptList | null;
  const back = { to: `/receiving${from?.search ?? ''}`, label: 'Receiving' };

  const query = useQuery({
    queryKey: ['/api/receipts', id],
    queryFn: ({ signal }) => api.get<ReceiptDetail>(`/api/receipts/${id}`, { signal }),
  });
  const receipt = query.data;
  if (!receipt) {
    return (
      <>
        <PageHeader title="Receipt" back={back} />
        {query.isPending ? (
          <Loading />
        ) : (
          <ErrorState error={query.error} onRetry={() => query.refetch()} />
        )}
      </>
    );
  }

  const { status, dockBin } = receipt;
  const mayWork = mayOpen(role, { roles: ['warehouse'] });
  const isCounting = mayWork && (status === 'arrived' || status === 'counting');
  return (
    <>
      <PageHeader
        title={receipt.reference}
        back={back}
        actions={
          mayWork && (
            <>
              {status === 'expected' && (
                <Button variant="primary" onClick={() => setDialog('dock')}>
                  Goods have arrived
                </Button>
              )}
              {status === 'completed' && <ButtonLink to="/putaway">Go to putaway</ButtonLink>}
            </>
          )
        }
      >
        <ReceiptStatusBadge status={status} /> {receipt.customer.name}
        {receipt.customerRef && `, ${receipt.customerRef}`}
      </PageHeader>

      {isCounting ? (
        <CountForm
          receipt={receipt}
          onAddItem={() => setDialog('item')}
          onCounted={() => setDialog('complete')}
        />
      ) : (
        <Table
          caption="Items"
          columns={status === 'expected' ? announcedColumns : countedColumns}
          rows={receipt.lines}
          rowKey={(line) => line.sku.id}
          empty={<EmptyState title="No items" />}
        />
      )}
      <Card
        title="Details"
        actions={isCounting && <Button onClick={() => setDialog('dock')}>Change dock</Button>}
      >
        <Facts
          items={{
            Warehouse: `${receipt.warehouse.code} ${receipt.warehouse.name}`,
            Dock: dockBin?.code,
            'Expected on': receipt.expectedOn && formatDay(receipt.expectedOn),
            Arrived: <DateTime value={receipt.arrivedAt} />,
            Completed: <DateTime value={receipt.completedAt} />,
          }}
        />
      </Card>

      {dialog === 'dock' && <DockDialog receipt={receipt} onClose={close} />}
      {dialog === 'item' && <AddItemDialog receipt={receipt} onClose={close} />}
      {dialog === 'complete' && <CompleteDialog receipt={receipt} onClose={close} />}
    </>
  );
}

const countOrDash = (count: number | null) => (count === null ? '–' : formatCount(count));

const itemColumns: Column<ReceiptLine>[] = [
  { header: 'Item', cell: ({ sku }) => sku.code },
  { header: 'Name', cell: ({ sku }) => sku.name, wideOnly: true },
];

const expected: Column<ReceiptLine> = {
  header: 'Expected',
  cell: (line) => formatCount(line.expectedQuantity),
  align: 'end',
};

const announcedColumns = [...itemColumns, expected];

const countedColumns: Column<ReceiptLine>[] = [
  ...itemColumns,
  { ...expected, wideOnly: true },
  { header: 'Counted', cell: (line) => countOrDash(line.countedQuantity), align: 'end' },
  {
    header: 'Difference',
    cell: ({ difference }) => (difference ? formatChange(difference) : '–'),
    align: 'end',
  },
];

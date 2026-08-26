import { RECEIPT_STATUSES, type ReceiptStatus, type ReceiptSummary } from '@haulboard/contracts';
import { Link, useLocation } from 'react-router';
import { useCursorList } from '../../api/cursor-list';
import {
  EmptyState,
  ErrorState,
  FilterBar,
  Loading,
  LoadMore,
  PageHeader,
  SelectField,
  Table,
  TextField,
  useUrlFilters,
  type Column,
} from '../../components';
import { formatDay } from '../../format';
import { RECEIPT_STATUS, ReceiptStatusBadge } from './ReceiptStatusBadge';
import { useWarehouses, warehouseOptions } from './use-warehouses';

const STATUS_OPTIONS = RECEIPT_STATUSES.map((status) => ({
  value: status,
  label: RECEIPT_STATUS[status].label,
}));

/** What the detail page gets, so that it can link back to the same filters. */
export interface FromReceiptList {
  search: string;
}

const columns: Column<ReceiptSummary>[] = [
  { header: 'Reference', cell: (receipt) => <ReceiptLink receipt={receipt} /> },
  { header: 'Status', cell: ({ status }) => <ReceiptStatusBadge status={status} /> },
  { header: 'Customer', cell: ({ customer }) => customer.name },
  { header: 'Customer reference', cell: (row) => row.customerRef ?? '–', wideOnly: true },
  { header: 'Warehouse', cell: ({ warehouse }) => warehouse.code, wideOnly: true },
  {
    header: 'Expected on',
    cell: ({ expectedOn }) => (expectedOn ? formatDay(expectedOn) : '–'),
    wideOnly: true,
  },
];

export function ReceiptsPage() {
  const { data: warehouses } = useWarehouses();
  const filters = useUrlFilters(['q', 'status', 'warehouse']);
  const { q, status, warehouse } = filters.applied;
  const list = useCursorList<ReceiptSummary>('/api/receipts', {
    q,
    // The address may be old or edited by hand.
    status: RECEIPT_STATUSES.includes(status as ReceiptStatus) ? status : undefined,
    warehouseId: warehouse,
  });

  return (
    <>
      <PageHeader title="Receiving" />
      <FilterBar filters={filters}>
        <TextField
          label="Reference"
          type="search"
          maxLength={100}
          value={filters.draft.q}
          onChange={(event) => filters.setDraft({ q: event.target.value })}
        />
        <SelectField
          label="Status"
          placeholder="All statuses"
          options={STATUS_OPTIONS}
          value={filters.draft.status}
          onChange={(event) => filters.apply({ status: event.target.value })}
        />
        <SelectField
          label="Warehouse"
          placeholder="All warehouses"
          options={warehouseOptions(warehouses)}
          value={filters.draft.warehouse}
          onChange={(event) => filters.apply({ warehouse: event.target.value })}
        />
      </FilterBar>
      {list.isPending && <Loading />}
      {list.error && <ErrorState error={list.error} onRetry={list.retry} />}
      {!list.isPending && !list.error && (
        <>
          <Table
            caption="Receipts"
            columns={columns}
            rows={list.items}
            rowKey={(receipt) => receipt.id}
            empty={
              filters.isActive ? (
                <EmptyState title="No receipts match these filters">
                  Look for the number on the delivery note, or clear the filters.
                </EmptyState>
              ) : (
                <EmptyState title="No receipts yet">
                  They appear here when somebody announces goods.
                </EmptyState>
              )
            }
          />
          <LoadMore {...list} />
        </>
      )}
    </>
  );
}

function ReceiptLink({ receipt }: { receipt: ReceiptSummary }) {
  const { search } = useLocation();
  const state: FromReceiptList = { search };
  return (
    <Link to={`/receiving/${receipt.id}`} state={state}>
      {receipt.reference}
    </Link>
  );
}

import type { OrderSummary, Warehouse } from '@haulboard/contracts';
import { Link, useLocation } from 'react-router';
import { useCursorList } from '../../api/cursor-list';
import {
  DateTime,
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
import { formatServiceLevel } from '../../format';
import { InWarehouse } from './InWarehouse';

/** The steps of this page. The first one is what people come for. */
const STEPS = [
  { value: 'picked', label: 'Ready to pack' },
  { value: 'packed', label: 'Packed' },
  { value: 'dispatched', label: 'Dispatched' },
];

/** What the page of an order gets, so that it can link back to the same filters. */
export interface FromPacking {
  search: string;
}

const columns: Column<OrderSummary>[] = [
  { header: 'Order', cell: (order) => <OrderLink order={order} /> },
  { header: 'Service', cell: ({ serviceLevel }) => formatServiceLevel(serviceLevel) },
  { header: 'Customer', cell: ({ customer }) => customer.name },
  { header: 'To', cell: ({ shipTo }) => `${shipTo.city}, ${shipTo.region}`, wideOnly: true },
  { header: 'Picked', cell: ({ pickedAt }) => <DateTime value={pickedAt} />, wideOnly: true },
];

export function PackingPage() {
  return (
    <>
      <PageHeader title="Packing" />
      <InWarehouse>{(warehouse) => <Orders warehouse={warehouse} />}</InWarehouse>
    </>
  );
}

function Orders({ warehouse }: { warehouse: Warehouse }) {
  const filters = useUrlFilters(['q', 'status']);
  const { q } = filters.applied;
  const status = filters.applied.status || 'picked';
  const list = useCursorList<OrderSummary>('/api/orders', { q, status, warehouseId: warehouse.id });

  return (
    <>
      <FilterBar filters={filters}>
        <TextField
          label="Order number"
          type="search"
          maxLength={100}
          value={filters.draft.q}
          onChange={(event) => filters.setDraft({ q: event.target.value })}
        />
        <SelectField
          label="Status"
          options={STEPS}
          value={status}
          onChange={(event) => filters.apply({ status: event.target.value })}
        />
      </FilterBar>
      {list.isPending && <Loading />}
      {list.error && <ErrorState error={list.error} onRetry={list.retry} />}
      {!list.isPending && !list.error && (
        <>
          <Table
            caption="Orders"
            columns={columns}
            rows={list.items}
            rowKey={(order) => order.id}
            empty={
              q || status !== 'picked' ? (
                <EmptyState title="No orders match these filters" />
              ) : (
                <EmptyState title="Nothing to pack">
                  Orders appear here when their last item is picked.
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

function OrderLink({ order }: { order: OrderSummary }) {
  const { search } = useLocation();
  const state: FromPacking = { search };
  return (
    <Link to={`/packing/${order.id}`} state={state}>
      {order.reference}
    </Link>
  );
}

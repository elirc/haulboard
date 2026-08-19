import {
  expectedDate,
  SHIPMENT_STATUSES,
  type Role,
  type ShipmentStatus,
  type ShipmentSummary,
} from '@haulboard/contracts';
import { Link, useLocation } from 'react-router';
import { useCursorList } from '../../api/cursor-list';
import { fieldErrors } from '../../api/errors';
import {
  DateTime,
  EmptyState,
  ErrorState,
  FilterBar,
  Loading,
  LoadMore,
  PageHeader,
  SelectField,
  StatusBadge,
  Table,
  TextField,
  shipmentStatusLabel,
  useUrlFilters,
  type Column,
} from '../../components';
import { formatServiceLevel, startOfDay } from '../../format';
import { useCurrentUser } from '../../session/session';
import { useCustomer } from '../customers/use-customer';

const STATUS_OPTIONS = SHIPMENT_STATUSES.map((status) => ({
  value: status,
  label: shipmentStatusLabel(status),
}));

/** What the detail page gets, so that it can link back to the same filters. */
export interface FromShipmentList {
  search: string;
}

export function ShipmentsPage() {
  const { role } = useCurrentUser();
  const filters = useUrlFilters(['q', 'status', 'from', 'to', 'customer']);
  const { q, status, from, to, customer } = filters.applied;
  const list = useCursorList<ShipmentSummary>('/api/shipments', {
    q,
    // The address may be old or edited by hand.
    status: SHIPMENT_STATUSES.includes(status as ShipmentStatus) ? status : undefined,
    createdFrom: startOfDay(from),
    // The API leaves the end out, people mean the whole day.
    createdTo: startOfDay(to, 1),
    customerId: customer,
  });
  const errors = fieldErrors(list.error);

  return (
    <>
      <PageHeader title="Shipments">
        {customer && role !== 'customer' && <OnlyCustomer id={customer} />}
      </PageHeader>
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
        <TextField
          label="Created from"
          type="date"
          value={filters.draft.from}
          max={filters.draft.to || undefined}
          onChange={(event) => filters.setDraft({ from: event.target.value })}
        />
        <TextField
          label="Created until"
          type="date"
          value={filters.draft.to}
          min={filters.draft.from || undefined}
          onChange={(event) => filters.setDraft({ to: event.target.value })}
          error={errors.createdTo && 'Choose the same day or a later one'}
        />
      </FilterBar>
      {list.isPending && <Loading />}
      {list.error && <ErrorState error={list.error} onRetry={list.retry} />}
      {!list.isPending && !list.error && (
        <>
          <Table
            caption="Shipments"
            columns={columnsFor(role)}
            rows={list.items}
            rowKey={(shipment) => shipment.id}
            empty={
              filters.isActive ? (
                <EmptyState title="No shipments match these filters">
                  Check the reference, or clear the filters to see everything.
                </EmptyState>
              ) : (
                <EmptyState title="No shipments yet">
                  New shipments appear here as soon as they are created.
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

/**
 * When it arrived, or when we expect it. A promise that has passed stays, because it says that
 * the shipment is late. The API keeps the old dates of a cancelled one.
 */
function deliveryDate(shipment: ShipmentSummary): string | null {
  if (shipment.status === 'cancelled') return null;
  return shipment.deliveredAt ?? expectedDate(shipment) ?? shipment.promisedAt;
}

function columnsFor(role: Role): Column<ShipmentSummary>[] {
  const isStaff = role !== 'customer';
  const columns: Column<ShipmentSummary>[] = [
    { header: 'Reference', cell: (shipment) => <ShipmentLink shipment={shipment} /> },
    { header: 'Status', cell: ({ status }) => <StatusBadge status={status} /> },
    {
      header: 'To',
      cell: ({ destination: { city, region } }) => `${city}, ${region}`,
      // A phone has room for three columns, and staff need the customer more.
      wideOnly: isStaff,
    },
    { header: 'Service', cell: (row) => formatServiceLevel(row.serviceLevel), wideOnly: true },
    { header: 'Customer reference', cell: (row) => row.customerRef ?? '–', wideOnly: true },
    {
      header: 'Delivery',
      cell: (row) => <DateTime value={deliveryDate(row)} dateOnly />,
      wideOnly: true,
    },
    { header: 'Created', cell: (row) => <DateTime value={row.createdAt} />, wideOnly: true },
  ];
  if (isStaff) {
    columns.splice(2, 0, { header: 'Customer', cell: ({ customer }) => customer.name });
  }
  return columns;
}

function ShipmentLink({ shipment }: { shipment: ShipmentSummary }) {
  const { search } = useLocation();
  const state: FromShipmentList = { search };
  return (
    <Link to={`/shipments/${shipment.id}`} state={state}>
      {shipment.reference}
    </Link>
  );
}

/** Staff get here from the page of a customer. */
function OnlyCustomer({ id }: { id: string }) {
  const { data: customer } = useCustomer(id);
  return <>Only {customer ? customer.name : 'one customer'}</>;
}

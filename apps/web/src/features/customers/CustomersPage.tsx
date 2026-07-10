import { CUSTOMER_STATUSES, type CustomerStatus, type CustomerView } from '@haulboard/contracts';
import { Link } from 'react-router';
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
import { CUSTOMER_STATUS, CustomerStatusBadge } from './CustomerStatusBadge';

const STATUS_OPTIONS = CUSTOMER_STATUSES.map((status) => ({
  value: status,
  label: CUSTOMER_STATUS[status].label,
}));

const columns: Column<CustomerView>[] = [
  { header: 'Name', cell: ({ id, name }) => <Link to={`/customers/${id}`}>{name}</Link> },
  { header: 'Code', cell: (customer) => customer.code },
  { header: 'Status', cell: ({ status }) => <CustomerStatusBadge status={status} /> },
  { header: 'Billing email', cell: (customer) => customer.billingEmail, wideOnly: true },
  {
    header: 'Customer since',
    cell: (customer) => <DateTime value={customer.createdAt} dateOnly />,
    wideOnly: true,
  },
];

export function CustomersPage() {
  const filters = useUrlFilters(['q', 'status']);
  const { q, status } = filters.applied;
  const list = useCursorList<CustomerView>('/api/customers', {
    q,
    status: CUSTOMER_STATUSES.includes(status as CustomerStatus) ? status : undefined,
  });

  return (
    <>
      <PageHeader title="Customers" />
      <FilterBar filters={filters}>
        <TextField
          label="Name or code"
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
      </FilterBar>
      {list.isPending && <Loading />}
      {list.error && <ErrorState error={list.error} onRetry={list.retry} />}
      {!list.isPending && !list.error && (
        <>
          <Table
            caption="Customers"
            columns={columns}
            rows={list.items}
            rowKey={(customer) => customer.id}
            empty={
              <EmptyState
                title={filters.isActive ? 'No customers match these filters' : 'No customers yet'}
              />
            }
          />
          <LoadMore {...list} />
        </>
      )}
    </>
  );
}

import {
  INVOICE_STATUSES,
  type InvoiceStatus,
  type InvoiceView,
  type Role,
} from '@haulboard/contracts';
import { Link, useLocation } from 'react-router';
import { usePagedList } from '../../api/paged-list';
import {
  DateTime,
  EmptyState,
  ErrorState,
  FilterBar,
  Loading,
  PageHeader,
  Pager,
  SelectField,
  Table,
  useUrlFilters,
  type Column,
} from '../../components';
import { formatDay, formatMoney } from '../../format';
import { useCurrentUser } from '../../session/session';
import { openCents } from './amounts';
import { INVOICE_STATUS, InvoiceStatusBadge } from './InvoiceStatusBadge';

const STATUS_OPTIONS = INVOICE_STATUSES.map((status) => ({
  value: status,
  label: INVOICE_STATUS[status].label,
}));

/** What the detail page gets, so that it can link back to the same filters. */
export interface FromInvoiceList {
  search: string;
}

/** Customers see their own invoices here, and billing staff see all of them. */
export function InvoicesPage() {
  const { role } = useCurrentUser();
  const filters = useUrlFilters(['status', 'page']);
  const { status, page } = filters.applied;
  const list = usePagedList<InvoiceView>('/api/invoices', {
    // The address may be old or edited by hand.
    status: INVOICE_STATUSES.includes(status as InvoiceStatus) ? status : undefined,
    page: /^[1-9]\d{0,3}$/.test(page) ? page : undefined,
  });

  return (
    <>
      <PageHeader title="Invoices" />
      <FilterBar filters={filters}>
        <SelectField
          label="Status"
          placeholder="All statuses"
          options={STATUS_OPTIONS}
          value={filters.draft.status}
          onChange={(event) => filters.apply({ status: event.target.value, page: '' })}
        />
      </FilterBar>
      {list.isPending && <Loading />}
      {list.error && <ErrorState error={list.error} onRetry={list.retry} />}
      {!list.isPending && !list.error && (
        <>
          <Table
            caption="Invoices"
            columns={columnsFor(role)}
            rows={list.items}
            rowKey={(invoice) => invoice.id}
            empty={
              filters.isActive ? (
                <EmptyState title="No invoices match these filters" />
              ) : (
                <EmptyState title="No invoices yet">
                  We make one at the start of each month for the shipments of the month before.
                </EmptyState>
              )
            }
          />
          <Pager
            {...list}
            label="invoices"
            onPage={(next) => filters.apply({ page: String(next) })}
          />
        </>
      )}
    </>
  );
}

function columnsFor(role: Role): Column<InvoiceView>[] {
  const isStaff = role !== 'customer';
  const columns: Column<InvoiceView>[] = [
    { header: 'Number', cell: (invoice) => <InvoiceLink invoice={invoice} /> },
    { header: 'Status', cell: ({ status }) => <InvoiceStatusBadge status={status} /> },
    { header: 'Due', cell: ({ dueDate }) => formatDay(dueDate), wideOnly: true },
    {
      header: 'Issued',
      cell: ({ issuedAt }) => <DateTime value={issuedAt} dateOnly />,
      wideOnly: true,
    },
    {
      header: 'Total',
      cell: ({ totalCents, currency }) => formatMoney(totalCents, currency),
      align: 'end',
      wideOnly: true,
    },
    {
      header: 'Still open',
      cell: (invoice) => formatMoney(openCents(invoice), invoice.currency),
      align: 'end',
      // A phone has room for three columns, and staff need the customer more.
      wideOnly: isStaff,
    },
  ];
  if (isStaff) columns.splice(2, 0, { header: 'Customer', cell: ({ billedTo }) => billedTo.name });
  return columns;
}

function InvoiceLink({ invoice }: { invoice: InvoiceView }) {
  const { search } = useLocation();
  const state: FromInvoiceList = { search };
  return (
    <Link to={`/invoices/${invoice.id}`} state={state}>
      {invoice.number}
    </Link>
  );
}

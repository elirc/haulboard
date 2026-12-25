import type { ExceptionState, ExceptionSummary } from '@haulboard/contracts';
import { Link, useLocation } from 'react-router';
import { useCursorList } from '../../../api/cursor-list';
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
  useUrlFilters,
  type Column,
} from '../../../components';
import styles from './exceptions.module.css';
import { ResolutionBadge } from './ResolutionBadge';

/** What the detail page gets, so that it can link back to the same filters. */
export interface FromExceptionList {
  search: string;
}

/** The queue of dispatch: every shipment that waits for a person. */
export function ExceptionsPage() {
  const filters = useUrlFilters(['state', 'assignee']);
  const { assignee } = filters.applied;
  const state: ExceptionState = filters.applied.state === 'resolved' ? 'resolved' : 'open';
  const list = useCursorList<ExceptionSummary>('/api/exceptions', {
    state,
    // The address may be old or edited by hand.
    assignee: assignee === 'me' || assignee === 'nobody' ? assignee : undefined,
  });

  return (
    <>
      <PageHeader title="Exceptions">
        {state === 'open' ? 'What waits longest comes first' : 'What ended last comes first'}
      </PageHeader>
      <FilterBar filters={filters}>
        <SelectField
          label="Show"
          placeholder="Open"
          options={[{ value: 'resolved', label: 'Resolved' }]}
          value={state === 'open' ? '' : state}
          onChange={(event) => filters.apply({ state: event.target.value })}
        />
        <SelectField
          label="Taken by"
          placeholder="All"
          options={[
            { value: 'me', label: 'Me' },
            { value: 'nobody', label: 'Nobody' },
          ]}
          value={filters.draft.assignee}
          onChange={(event) => filters.apply({ assignee: event.target.value })}
        />
      </FilterBar>
      {list.isPending && <Loading />}
      {list.error && <ErrorState error={list.error} onRetry={list.retry} />}
      {!list.isPending && !list.error && (
        <>
          <Table
            caption="Exceptions"
            columns={columnsFor(state)}
            rows={list.items}
            rowKey={(exception) => exception.id}
            empty={
              filters.isActive ? (
                <EmptyState title="No exceptions match these filters" />
              ) : (
                <EmptyState title="No open exceptions">
                  A shipment comes here when a carrier, a driver or one of us reports a problem.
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

function columnsFor(state: ExceptionState): Column<ExceptionSummary>[] {
  return [
    { header: 'Shipment', cell: (exception) => <ExceptionLink exception={exception} /> },
    { header: 'Reason', cell: ({ reason }) => <span className={styles.reason}>{reason}</span> },
    state === 'open'
      ? { header: 'Taken by', cell: ({ assignee }) => assignee?.name ?? 'Nobody' }
      : { header: 'Ended', cell: (row) => <ResolutionBadge resolution={row.resolution} /> },
    { header: 'Customer', cell: ({ customer }) => customer.name, wideOnly: true },
    { header: 'Carrier', cell: ({ carrier }) => carrier?.name ?? '–', wideOnly: true },
    state === 'open'
      ? { header: 'Since', cell: (row) => <DateTime value={row.createdAt} />, wideOnly: true }
      : { header: 'On', cell: (row) => <DateTime value={row.resolvedAt} />, wideOnly: true },
  ];
}

function ExceptionLink({ exception }: { exception: ExceptionSummary }) {
  const { search } = useLocation();
  const from: FromExceptionList = { search };
  return (
    <Link to={`/exceptions/${exception.id}`} state={from}>
      {exception.shipment.reference}
    </Link>
  );
}

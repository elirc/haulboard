import type { Sku } from '@haulboard/contracts';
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
  Table,
  TextField,
  useUrlFilters,
  type Column,
} from '../../components';

const columns: Column<Sku>[] = [
  { header: 'Item', cell: ({ id, code }) => <Link to={`/stock/${id}`}>{code}</Link> },
  { header: 'Name', cell: ({ name }) => name },
  {
    header: 'Added',
    cell: ({ createdAt }) => <DateTime value={createdAt} dateOnly />,
    wideOnly: true,
  },
];

export function StockPage() {
  const filters = useUrlFilters(['q']);
  const list = useCursorList<Sku>('/api/skus', { q: filters.applied.q });

  return (
    <>
      <PageHeader title="Stock" />
      <FilterBar filters={filters}>
        <TextField
          label="Item code or name"
          type="search"
          maxLength={100}
          value={filters.draft.q}
          onChange={(event) => filters.setDraft({ q: event.target.value })}
        />
      </FilterBar>
      {list.isPending && <Loading />}
      {list.error && <ErrorState error={list.error} onRetry={list.retry} />}
      {!list.isPending && !list.error && (
        <>
          <Table
            caption="Items"
            columns={columns}
            rows={list.items}
            rowKey={(sku) => sku.id}
            empty={<EmptyState title={filters.isActive ? 'No items match this' : 'No items yet'} />}
          />
          <LoadMore {...list} />
        </>
      )}
    </>
  );
}

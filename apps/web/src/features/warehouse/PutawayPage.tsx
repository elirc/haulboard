import type { PutawayItem, PutawayList, Warehouse } from '@haulboard/contracts';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../../api/client';
import {
  Button,
  EmptyState,
  ErrorState,
  FilterBar,
  Loading,
  PageHeader,
  Table,
  TextField,
  useUrlFilters,
  type Column,
} from '../../components';
import { formatCount } from '../../format';
import { BinCode } from './BinCode';
import { InWarehouse } from './InWarehouse';
import { PutAwayDialog } from './PutAwayDialog';
import styles from './PutawayPage.module.css';

export function PutawayPage() {
  return (
    <>
      <PageHeader title="Putaway">From the dock to a shelf</PageHeader>
      <InWarehouse>{(warehouse) => <OnTheDock warehouse={warehouse} />}</InWarehouse>
    </>
  );
}

function OnTheDock({ warehouse }: { warehouse: Warehouse }) {
  const path = `/api/warehouses/${warehouse.id}/putaway`;
  const filters = useUrlFilters(['q']);
  const { q } = filters.applied;
  const { data, isPending, error, refetch } = useQuery({
    queryKey: [path, { q }],
    queryFn: ({ signal }) => api.get<PutawayList>(path, { query: { q, limit: 100 }, signal }),
  });
  // The item as it was when the dialog opened. See `expectedOnHand` there.
  const [chosen, setChosen] = useState<PutawayItem | null>(null);

  const columns: Column<PutawayItem>[] = [
    {
      header: 'Item',
      cell: ({ sku, bin }) => (
        <>
          {sku.code}
          <span className={styles.dock}>{bin.code}</span>
        </>
      ),
    },
    { header: 'Name', cell: ({ sku }) => sku.name, wideOnly: true },
    { header: 'Customer', cell: ({ customer }) => customer.name, wideOnly: true },
    { header: 'Dock', cell: ({ bin }) => <BinCode bin={bin} />, wideOnly: true },
    { header: 'Units', cell: ({ available }) => formatCount(available), align: 'end' },
    {
      header: 'Suggested shelf',
      cell: ({ suggestion }) => (suggestion ? <BinCode bin={suggestion.bin} /> : '–'),
      wideOnly: true,
    },
    {
      header: 'Work',
      cell: (item) => (
        <Button aria-label={`Put away ${item.sku.code}`} onClick={() => setChosen(item)}>
          Put away
        </Button>
      ),
      align: 'end',
    },
  ];

  return (
    <>
      <FilterBar filters={filters}>
        <TextField
          label="Item code or name"
          type="search"
          maxLength={100}
          value={filters.draft.q}
          onChange={(event) => filters.setDraft({ q: event.target.value })}
        />
      </FilterBar>
      {isPending && <Loading />}
      {!data && error && <ErrorState error={error} onRetry={() => refetch()} />}
      {data && (
        <>
          <Table
            caption="On the dock"
            columns={columns}
            rows={data.items}
            rowKey={({ sku, bin }) => `${sku.id} ${bin.id}`}
            empty={
              filters.isActive ? (
                <EmptyState title="Nothing on the dock matches this" />
              ) : (
                <EmptyState title="The dock is empty">
                  Goods appear here when their receipt is completed.
                </EmptyState>
              )
            }
          />
          {data.total > data.items.length && (
            <p>
              First {data.items.length} of {formatCount(data.total)}. The next ones move up when
              these are put away.
            </p>
          )}
        </>
      )}
      {chosen && (
        <PutAwayDialog warehouseId={warehouse.id} item={chosen} onClose={() => setChosen(null)} />
      )}
    </>
  );
}

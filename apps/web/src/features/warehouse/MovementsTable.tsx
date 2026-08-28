import type { StockMovementList, StockMovementView } from '@haulboard/contracts';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { api } from '../../api/client';
import { DateTime, EmptyState, ErrorState, Loading, Table, type Column } from '../../components';
import { formatChange } from '../../format';
import { BinCode } from './BinCode';
import { MOVEMENT_KIND } from './movements';

interface MovementsTableProps {
  warehouseId: string;
  /** Only this item. */
  skuId?: string;
}

/** The latest changes to the stock, newest first. */
export function MovementsTable({ warehouseId, skuId }: MovementsTableProps) {
  const path = `/api/warehouses/${warehouseId}/movements`;
  const { data, isPending, error, refetch } = useQuery({
    queryKey: [path, { skuId }],
    queryFn: ({ signal }) => api.get<StockMovementList>(path, { query: { skuId }, signal }),
  });
  if (isPending) return <Loading />;
  if (!data) return <ErrorState error={error} onRetry={() => refetch()} />;
  return (
    <Table
      caption="Movements"
      columns={skuId ? columns : [itemColumn, ...columns]}
      rows={data.items}
      rowKey={(movement) => movement.id}
      empty={<EmptyState title="Nothing has moved here yet" />}
    />
  );
}

const itemColumn: Column<StockMovementView> = {
  header: 'Item',
  cell: ({ sku }) => <Link to={`/stock/${sku.id}`}>{sku.code}</Link>,
};
const columns: Column<StockMovementView>[] = [
  { header: 'What', cell: (movement) => <What movement={movement} /> },
  { header: 'Bin', cell: ({ bin }) => <BinCode bin={bin} /> },
  { header: 'On hand', cell: (row) => changeOrDash(row.onHandChange), align: 'end' },
  {
    header: 'Reserved',
    cell: (row) => changeOrDash(row.reservedChange),
    align: 'end',
    wideOnly: true,
  },
  { header: 'When', cell: ({ createdAt }) => <DateTime value={createdAt} />, wideOnly: true },
];

const changeOrDash = (units: number) => (units === 0 ? '–' : formatChange(units));

function What({ movement: { kind, cause, reason } }: { movement: StockMovementView }) {
  const label = MOVEMENT_KIND[kind];
  if (cause?.type === 'receipt') return <Link to={`/receiving/${cause.id}`}>{label}</Link>;
  return reason ? `${label}: ${reason}` : label;
}

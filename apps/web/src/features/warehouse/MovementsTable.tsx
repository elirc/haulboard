import type { StockMovementList, StockMovementView } from '@haulboard/contracts';
import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { api } from '../../api/client';
import { DateTime, EmptyState, ErrorState, Loading, Table, type Column } from '../../components';
import { formatChange } from '../../format';
import { BinCode } from './BinCode';
import { MOVEMENT_KIND } from './movements';
import { PhoneLine } from './PhoneLine';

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
      columns={skuId ? forOneItem : forAllItems}
      rows={data.items}
      rowKey={(movement) => movement.id}
      empty={<EmptyState title="Nothing has moved here yet" />}
    />
  );
}

type MovementColumn = Column<StockMovementView>;

const itemColumn: MovementColumn = {
  header: 'Item',
  cell: ({ sku }) => <Link to={`/stock/${sku.id}`}>{sku.code}</Link>,
};
const whatColumn: MovementColumn = {
  header: 'What',
  cell: (movement) => <What movement={movement} />,
};
const binColumn: MovementColumn = { header: 'Bin', cell: ({ bin }) => <BinCode bin={bin} /> };
const otherColumns: MovementColumn[] = [
  { header: 'On hand', cell: (row) => changeOrDash(row.onHandChange), align: 'end' },
  {
    header: 'Reserved',
    cell: (row) => changeOrDash(row.reservedChange),
    align: 'end',
    wideOnly: true,
  },
  { header: 'When', cell: (row) => <DateTime value={row.createdAt} />, wideOnly: true },
];

/** Adds a second line for the phone, which has room for three columns. */
const withLine = (
  column: MovementColumn,
  line: (row: StockMovementView) => ReactNode,
): MovementColumn => ({
  ...column,
  cell: (row) => (
    <>
      {column.cell(row)}
      <PhoneLine>{line(row)}</PhoneLine>
    </>
  ),
});
const time = ({ createdAt }: StockMovementView) => <DateTime value={createdAt} />;

const forOneItem = [withLine(whatColumn, time), binColumn, ...otherColumns];
const forAllItems = [
  withLine(itemColumn, time),
  withLine(whatColumn, ({ bin }) => <BinCode bin={bin} />),
  { ...binColumn, wideOnly: true },
  ...otherColumns,
];

const changeOrDash = (units: number) => (units === 0 ? '–' : formatChange(units));

function What({ movement: { kind, cause, reason } }: { movement: StockMovementView }) {
  const label = MOVEMENT_KIND[kind];
  if (cause?.type === 'receipt') return <Link to={`/receiving/${cause.id}`}>{label}</Link>;
  return reason ? `${label}: ${reason}` : label;
}

import type { BinRef, SkuStock, StockTotals, WarehouseRef } from '@haulboard/contracts';
import { useQuery } from '@tanstack/react-query';
import { useParams } from 'react-router';
import { api } from '../../api/client';
import {
  Card,
  EmptyState,
  ErrorState,
  Facts,
  Loading,
  PageHeader,
  Table,
  type Column,
} from '../../components';
import { formatCount } from '../../format';
import { mayOpen } from '../../session/RequireRole';
import { useCurrentUser } from '../../session/session';
import { InWarehouse } from './InWarehouse';
import { MovementsTable } from './MovementsTable';
import styles from './ItemPage.module.css';
import { MOVEMENT_ROLES } from './movements';

/** How much we have of one item, and for staff also on which shelves and why. */
export function ItemPage() {
  const id = useParams().id!;
  const { role } = useCurrentUser();
  const query = useQuery({
    queryKey: ['/api/skus', id, 'stock'],
    queryFn: ({ signal }) => api.get<SkuStock>(`/api/skus/${id}/stock`, { signal }),
  });
  const stock = query.data;
  const back = { to: '/stock', label: 'Stock' };
  if (!stock) {
    return (
      <>
        <PageHeader title="Item" back={back} />
        {query.isPending ? (
          <Loading />
        ) : (
          <ErrorState error={query.error} onRetry={() => query.refetch()} />
        )}
      </>
    );
  }

  const places = placesOf(stock);
  return (
    <>
      <PageHeader title={stock.sku.code} back={back}>
        {stock.sku.name}
      </PageHeader>
      <Card title="In all warehouses">
        <Facts
          items={{
            Available: formatCount(stock.available),
            'Reserved for orders': formatCount(stock.reserved),
            'On hand': formatCount(stock.onHand),
          }}
        />
      </Card>
      <h2 className={styles.heading}>Where it is</h2>
      <Table
        caption="Where it is"
        columns={places.some(({ bin }) => bin) ? [binColumn, ...placeColumns] : placeColumns}
        rows={places}
        rowKey={({ warehouse, bin }) => `${warehouse.id} ${bin?.id}`}
        empty={<EmptyState title="We have none of this item" />}
      />
      {mayOpen(role, { roles: MOVEMENT_ROLES }) && (
        <>
          <h2 className={styles.heading}>Movements</h2>
          <InWarehouse>
            {(warehouse) => <MovementsTable warehouseId={warehouse.id} skuId={id} />}
          </InWarehouse>
        </>
      )}
    </>
  );
}

interface Place extends StockTotals {
  warehouse: WarehouseRef;
  /** Customers only see the warehouse. */
  bin?: BinRef;
}

const placesOf = ({ warehouses }: SkuStock): Place[] =>
  warehouses.flatMap(({ bins, ...place }) =>
    bins ? bins.map((bin) => ({ ...bin, warehouse: place.warehouse })) : [place],
  );

const binColumn: Column<Place> = { header: 'Bin', cell: ({ bin }) => bin?.code };
const placeColumns: Column<Place>[] = [
  { header: 'Warehouse', cell: ({ warehouse }) => warehouse.code },
  { header: 'Available', cell: ({ available }) => formatCount(available), align: 'end' },
  { header: 'Reserved', cell: ({ reserved }) => formatCount(reserved), align: 'end' },
  { header: 'On hand', cell: ({ onHand }) => formatCount(onHand), align: 'end', wideOnly: true },
];

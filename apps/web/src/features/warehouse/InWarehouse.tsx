import type { Warehouse } from '@haulboard/contracts';
import { Fragment, useState, type ReactNode } from 'react';
import { EmptyState, ErrorState, Loading, SelectField } from '../../components';
import styles from './InWarehouse.module.css';
import { useWarehouses, warehouseOptions } from './use-warehouses';

const STORAGE_KEY = 'haulboard.warehouse';

interface InWarehouseProps {
  children: (warehouse: Warehouse) => ReactNode;
}

/**
 * For pages about the work in one building. People choose it once and the device remembers
 * it, because a handheld does not travel. So it is not in the address, as filters are.
 */
export function InWarehouse({ children }: InWarehouseProps) {
  const { data: warehouses, isPending, error, refetch } = useWarehouses();
  const [chosen, setChosen] = useState(() => localStorage.getItem(STORAGE_KEY));
  if (isPending) return <Loading />;
  if (!warehouses) return <ErrorState error={error} onRetry={() => refetch()} />;

  const warehouse =
    warehouses.length === 1 ? warehouses[0] : warehouses.find(({ id }) => id === chosen);
  function choose(id: string) {
    localStorage.setItem(STORAGE_KEY, id);
    setChosen(id);
  }

  return (
    <>
      <div className={styles.choice}>
        <SelectField
          label="Warehouse"
          placeholder={warehouse ? undefined : 'Choose a warehouse'}
          options={warehouseOptions(warehouses)}
          value={warehouse?.id ?? ''}
          onChange={(event) => choose(event.target.value)}
        />
      </div>
      {warehouse ? (
        <Fragment key={warehouse.id}>{children(warehouse)}</Fragment>
      ) : (
        <EmptyState title="Which warehouse do you work in?">
          Choose it once. This device remembers it.
        </EmptyState>
      )}
    </>
  );
}

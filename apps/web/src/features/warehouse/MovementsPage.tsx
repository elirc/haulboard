import type { StockMovementList, Warehouse } from '@haulboard/contracts';
import { useMutation } from '@tanstack/react-query';
import { api } from '../../api/client';
import { Button, FormError, PageHeader } from '../../components';
import { InWarehouse } from './InWarehouse';
import { movementsToCsv } from './movements';
import styles from './MovementsPage.module.css';
import { MovementsTable } from './MovementsTable';

/** About a year of one warehouse. */
const EXPORT_LIMIT = 100_000;

export function MovementsPage() {
  return (
    <>
      <PageHeader title="Stock movements" />
      <InWarehouse>
        {(warehouse) => (
          <>
            <Export warehouse={warehouse} />
            <MovementsTable warehouseId={warehouse.id} />
          </>
        )}
      </InWarehouse>
    </>
  );
}

function Export({ warehouse }: { warehouse: Warehouse }) {
  const load = useMutation({
    mutationFn: () =>
      api.get<StockMovementList>(`/api/warehouses/${warehouse.id}/movements`, {
        query: { limit: EXPORT_LIMIT },
      }),
    onSuccess: ({ items }) => saveFile(`movements-${warehouse.code}.csv`, movementsToCsv(items)),
  });
  return (
    <div className={styles.export}>
      <p>These are the latest 50. Export them for more.</p>
      <Button busy={load.isPending} onClick={() => load.mutate()}>
        Export CSV
      </Button>
      <FormError error={load.error} />
    </div>
  );
}

function saveFile(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

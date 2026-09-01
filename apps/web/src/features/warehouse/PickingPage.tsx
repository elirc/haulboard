import type { NextPick, Warehouse } from '@haulboard/contracts';
import { useMutation } from '@tanstack/react-query';
import { api } from '../../api/client';
import { Button, EmptyState, FormError, Loading, PageHeader } from '../../components';
import { InWarehouse } from './InWarehouse';
import styles from './PickingPage.module.css';
import { PickTaskForm } from './PickTaskForm';

export function PickingPage() {
  return (
    <>
      <PageHeader title="Picking">One stop at a time, in walking order</PageHeader>
      <InWarehouse>{(warehouse) => <Picking warehouse={warehouse} />}</InWarehouse>
    </>
  );
}

/**
 * Asking for a task takes it away from the others, so this waits until somebody asks. Who
 * has a task already gets the same one again, also after a reload.
 */
function Picking({ warehouse }: { warehouse: Warehouse }) {
  const next = useMutation({
    mutationFn: () => api.post<NextPick>(`/api/warehouses/${warehouse.id}/picks/next`),
  });
  const ask = () => next.mutate();

  if (next.isPending) return <Loading />;
  if (next.data?.task) {
    return (
      <PickTaskForm
        key={next.data.task.id}
        warehouseId={warehouse.id}
        task={next.data.task}
        onNext={ask}
        onPutBack={next.reset}
      />
    );
  }
  if (next.data) {
    return (
      <EmptyState title="Nothing left to pick" action={<Button onClick={ask}>Look again</Button>}>
        New tasks appear when stock is reserved for an order.
      </EmptyState>
    );
  }
  return (
    <div className={styles.start}>
      <FormError error={next.error} />
      <Button variant="primary" onClick={ask}>
        Get the next task
      </Button>
    </div>
  );
}

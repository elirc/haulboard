import type { ConfirmPickInput, PickTask } from '@haulboard/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { api, RequestError } from '../../api/client';
import { errorMessage } from '../../api/errors';
import {
  Button,
  Card,
  Dialog,
  EmptyState,
  ErrorState,
  FormError,
  Loading,
  SelectField,
  TextField,
  useToast,
} from '../../components';
import { formatCount } from '../../format';
import { BinCode } from './BinCode';
import { useBins } from './lookups';
import styles from './PickTaskForm.module.css';
import { refreshStock } from './refresh-stock';

interface PickTaskFormProps {
  warehouseId: string;
  task: PickTask;
  onNext: () => void;
  /** Somebody else can have the task now. */
  onPutBack: () => void;
}

export function PickTaskForm({ warehouseId, task, onNext, onPutBack }: PickTaskFormProps) {
  const { sku, quantity, order } = task;
  const client = useQueryClient();
  const toast = useToast();
  const tables = useBins(warehouseId, 'packing');
  // A picker brings a whole round to the same table.
  const tableKey = `haulboard.packing-table.${warehouseId}`;
  const [short, setShort] = useState<ConfirmPickInput | null>(null);

  const confirm = useMutation({
    // Sent again after a lost answer, the same numbers count once.
    mutationFn: (input: ConfirmPickInput) =>
      api.post<PickTask>(`/api/picks/${task.id}/confirm`, input),
    onSuccess: ({ pickedQuantity }) => {
      toast(`${formatCount(pickedQuantity ?? 0)} of ${sku.code} picked`);
      onNext();
    },
    onSettled: () => refreshStock(client),
  });
  const putBack = useMutation({
    mutationFn: () => api.post(`/api/picks/${task.id}/put-back`),
    onSuccess: onPutBack,
  });
  const busy = confirm.isPending || putBack.isPending;

  // Done or given away on another device. More answers for it would be refused as well.
  const refusal = [confirm.error, putBack.error].find(isGone);
  if (refusal) {
    return (
      <EmptyState
        title={errorMessage(refusal)}
        action={
          <Button variant="primary" onClick={onNext}>
            Get the next task
          </Button>
        }
      />
    );
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const pickedQuantity = Number(form.get('picked'));
    const table = String(form.get('table'));
    localStorage.setItem(tableKey, table);
    const input = { pickedQuantity, packingBinId: pickedQuantity > 0 ? table : undefined };
    if (pickedQuantity < quantity) setShort(input);
    else confirm.mutate(input);
  }

  if (tables.isPending) return <Loading />;
  if (!tables.data) return <ErrorState error={tables.error} onRetry={() => tables.refetch()} />;
  const remembered = localStorage.getItem(tableKey);
  const table =
    tables.data.find(({ id }) => id === remembered) ??
    (tables.data.length === 1 ? tables.data[0] : undefined);

  return (
    <Card>
      <div className={styles.task}>
        <h2 className={styles.bin}>
          <BinCode bin={task.bin} />
        </h2>
        <p className={styles.take}>
          Take <strong>{formatCount(quantity)}</strong> of <strong>{sku.code}</strong>
        </p>
        <p className={styles.about}>
          {sku.name}, for order {order.reference}
        </p>
      </div>
      {!short && <FormError error={confirm.error ?? putBack.error} />}
      <form className={styles.form} onSubmit={submit}>
        <TextField
          label="Picked"
          name="picked"
          type="number"
          inputMode="numeric"
          required
          min={0}
          max={quantity}
          defaultValue={quantity}
        />
        <SelectField
          label="Bring them to"
          name="table"
          required
          placeholder="Choose a packing table"
          hint={tables.data.length === 0 ? 'This warehouse has no packing table yet' : undefined}
          options={tables.data.map(({ id, code }) => ({ value: id, label: code }))}
          defaultValue={table?.id}
        />
        <div className={styles.buttons}>
          <Button
            busy={putBack.isPending}
            disabled={confirm.isPending}
            onClick={() => putBack.mutate()}
          >
            Leave it to somebody else
          </Button>
          <Button
            type="submit"
            variant="primary"
            busy={confirm.isPending}
            disabled={putBack.isPending}
          >
            Done
          </Button>
        </div>
      </form>

      {short && (
        <Dialog
          title={
            short.pickedQuantity === 0
              ? `None of the ${formatCount(quantity)}?`
              : `Only ${formatCount(short.pickedQuantity)} of ${formatCount(quantity)}?`
          }
          description={
            <p>
              The order goes on without the missing ones, and nobody looks for them again. Check the
              shelves around {task.bin.code} first.
            </p>
          }
          closeLabel="Look again"
          busy={confirm.isPending}
          onClose={() => setShort(null)}
          action={
            <Button
              variant="primary"
              busy={confirm.isPending}
              onClick={() => confirm.mutate(short)}
            >
              Yes, that is all
            </Button>
          }
        >
          <FormError error={confirm.error} />
        </Dialog>
      )}
    </Card>
  );
}

const isGone = (error: unknown) =>
  error instanceof RequestError && ['not_your_task', 'already_picked'].includes(error.code);

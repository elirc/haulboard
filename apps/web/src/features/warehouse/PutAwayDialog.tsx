import type { PutAwayInput, PutawayItem, PutawaySuggestion } from '@haulboard/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId, type FormEvent } from 'react';
import { api } from '../../api/client';
import { fieldErrors } from '../../api/errors';
import { Button, Dialog, FormError, TextField, useToast } from '../../components';
import { formatCount } from '../../format';
import styles from './DialogForm.module.css';
import { findShelf, UnknownCodeError } from './lookups';
import { refreshStock } from './refresh-stock';

interface PutAwayDialogProps {
  warehouseId: string;
  /** What the person saw. It stays the same while the dialog is open. */
  item: PutawayItem;
  onClose: () => void;
}

export function PutAwayDialog({ warehouseId, item, onClose }: PutAwayDialogProps) {
  const { sku, bin, onHand, available, suggestion } = item;
  const formId = useId();
  const client = useQueryClient();
  const toast = useToast();
  const move = useMutation({
    mutationFn: async ({ shelf, quantity }: { shelf: string; quantity: number }) => {
      const target =
        suggestion?.bin.code === shelf ? suggestion.bin : await findShelf(warehouseId, shelf);
      const input: PutAwayInput = {
        skuId: sku.id,
        fromBinId: bin.id,
        toBinId: target.id,
        quantity,
        // When the first try did arrive after all, the dock has less by now, and the API
        // refuses the second one.
        expectedOnHand: onHand,
      };
      await api.post(`/api/warehouses/${warehouseId}/putaway`, input);
    },
    onSuccess: (_, { shelf, quantity }) => {
      toast(`${formatCount(quantity)} of ${sku.code} put on ${shelf}`);
      onClose();
    },
    onSettled: () => refreshStock(client),
  });
  const shelfError =
    move.error instanceof UnknownCodeError ? move.error.message : fieldErrors(move.error).code;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    move.mutate({
      shelf: String(form.get('shelf')).trim().toUpperCase(),
      quantity: Number(form.get('quantity')),
    });
  }

  return (
    <Dialog
      title={`Put away ${sku.code}`}
      description={
        <p>
          {sku.name}: {formatCount(available)} at {bin.code}
        </p>
      }
      busy={move.isPending}
      onClose={onClose}
      action={
        <Button type="submit" form={formId} variant="primary" busy={move.isPending}>
          Put away
        </Button>
      }
    >
      {!shelfError && <FormError error={move.error} />}
      <form id={formId} className={styles.form} onSubmit={submit}>
        <TextField
          label="Units"
          name="quantity"
          type="number"
          inputMode="numeric"
          required
          min={1}
          max={available}
          defaultValue={available}
        />
        <TextField
          label="Shelf"
          name="shelf"
          hint={hintFor(suggestion)}
          required
          maxLength={20}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          defaultValue={suggestion?.bin.code}
          error={shelfError}
        />
      </form>
    </Dialog>
  );
}

function hintFor(suggestion: PutawaySuggestion | null): string {
  if (!suggestion) return 'No shelf is empty. Type or scan the one you use';
  const why = suggestion.reason === 'same_sku' ? 'has this item already' : 'is empty';
  return `${suggestion.bin.code} ${why}. Type or scan another one if you use that`;
}

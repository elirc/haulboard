import type { ReceiptDetail } from '@haulboard/contracts';
import { useId, type FormEvent } from 'react';
import { Button, Dialog, FormError, TextField } from '../../components';
import styles from './DialogForm.module.css';
import { findSku, UnknownCodeError } from './lookups';
import { postStep, useReceiptStep } from './use-receipt-step';

interface AddItemDialogProps {
  receipt: ReceiptDetail;
  onClose: () => void;
}

/** For goods that came without being announced. */
export function AddItemDialog({ receipt, onClose }: AddItemDialogProps) {
  const formId = useId();
  const add = useReceiptStep(
    receipt.id,
    async ({ code, countedQuantity }: { code: string; countedQuantity: number }) => {
      const sku = await findSku(receipt.customer, code);
      if (receipt.lines.some((line) => line.sku.id === sku.id)) {
        throw new UnknownCodeError(`${sku.code} is on the list already. Enter its total there`);
      }
      const line = { skuId: sku.id, countedQuantity, previousCount: null };
      return postStep(receipt.id, 'counts', { lines: [line] });
    },
  );
  const isUnknown = add.error instanceof UnknownCodeError;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    add.mutate(
      { code: String(form.get('code')).trim(), countedQuantity: Number(form.get('count')) },
      { onSuccess: onClose },
    );
  }

  return (
    <Dialog
      title="Add an item"
      busy={add.isPending}
      onClose={onClose}
      action={
        <Button type="submit" form={formId} variant="primary" busy={add.isPending}>
          Add item
        </Button>
      }
    >
      {!isUnknown && <FormError error={add.error} />}
      <form id={formId} className={styles.form} onSubmit={submit}>
        <TextField
          label="Item code"
          name="code"
          hint="Type or scan what is on the label"
          required
          maxLength={64}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          error={isUnknown ? add.error?.message : undefined}
        />
        <TextField
          label="Counted"
          name="count"
          type="number"
          inputMode="numeric"
          required
          min={1}
          max={1_000_000}
        />
      </form>
    </Dialog>
  );
}

import type { CountReceiptInput, ReceiptDetail, ReceiptLine } from '@haulboard/contracts';
import { useRef } from 'react';
import { RequestError } from '../../api/client';
import { Button, Card, FormError, TextField, useToast } from '../../components';
import { formatCount } from '../../format';
import styles from './CountForm.module.css';
import { postStep, useReceiptStep } from './use-receipt-step';

interface CountFormProps {
  receipt: ReceiptDetail;
  onAddItem: () => void;
  /** Everything on the screen is saved, and somebody wants to complete the receipt. */
  onCounted: () => void;
}

export function CountForm({ receipt, onAddItem, onCounted }: CountFormProps) {
  const form = useRef<HTMLFormElement>(null);
  const toast = useToast();
  const save = useReceiptStep(receipt.id, (input: CountReceiptInput) =>
    postStep(receipt.id, 'counts', input),
  );
  const refused = refusedCounts(save.error, save.variables);

  function send(then?: () => void) {
    if (!form.current?.reportValidity()) return;
    const lines = changedCounts(receipt.lines, new FormData(form.current));
    if (lines.length === 0) {
      if (then) then();
      else toast('These counts are saved already');
      return;
    }
    save.mutate({ lines }, { onSuccess: () => (then ? then() : toast('Counts saved')) });
  }

  return (
    <Card title="Count the goods">
      <p>Enter the total of each item, and 0 for what did not come.</p>
      <FormError error={save.error} />
      <form
        ref={form}
        className={styles.form}
        onSubmit={(event) => {
          event.preventDefault();
          if (!save.isPending) send();
        }}
      >
        <div className={styles.lines}>
          {receipt.lines.map(({ sku, expectedQuantity, countedQuantity }) => (
            <TextField
              // Starts again when the saved count changes. Somebody else may have counted too,
              // and what is on the screen has to be what `previousCount` says.
              key={`${sku.id} ${countedQuantity}`}
              label={`${sku.code}, ${sku.name}`}
              hint={
                expectedQuantity === 0
                  ? 'Nobody announced this'
                  : `${formatCount(expectedQuantity)} expected`
              }
              name={sku.id}
              type="number"
              inputMode="numeric"
              min={0}
              max={1_000_000}
              // A saved count can be corrected, not taken away.
              required={countedQuantity !== null}
              defaultValue={countedQuantity ?? undefined}
              error={
                refused.has(sku.id)
                  ? `You entered ${refused.get(sku.id)}, but somebody else has counted this too`
                  : undefined
              }
            />
          ))}
        </div>
        <div className={styles.buttons}>
          <Button onClick={onAddItem}>Add an item</Button>
          <Button type="submit" busy={save.isPending}>
            Save counts
          </Button>
          <Button variant="primary" busy={save.isPending} onClick={() => send(onCounted)}>
            Complete receipt
          </Button>
        </div>
      </form>
    </Card>
  );
}

function changedCounts(lines: readonly ReceiptLine[], form: FormData): CountReceiptInput['lines'] {
  return lines.flatMap(({ sku, countedQuantity: previousCount }) => {
    const text = String(form.get(sku.id) ?? '');
    const countedQuantity = Number(text);
    if (text === '' || countedQuantity === previousCount) return [];
    return [{ skuId: sku.id, countedQuantity, previousCount }];
  });
}

/**
 * What this person entered for items that somebody else counted in between. The field shows
 * the other count by then, and people need both numbers to find out what is right.
 */
function refusedCounts(error: unknown, sent?: CountReceiptInput): Map<string, number> {
  const details = error instanceof RequestError && error.code === 'count_changed' && error.details;
  if (!sent || !Array.isArray(details)) return new Map();
  const changed = new Set((details as { skuId?: string }[]).map(({ skuId }) => skuId));
  return new Map(
    sent.lines
      .filter(({ skuId }) => changed.has(skuId))
      .map(({ skuId, countedQuantity }) => [skuId, countedQuantity]),
  );
}

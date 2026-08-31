import type { CountReceiptInput, ReceiptDetail, ReceiptLine } from '@haulboard/contracts';
import { useRef, useState } from 'react';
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

/**
 * What this person typed and has not saved, by item. `previousCount` is the saved count that
 * they saw when they started. So when somebody else saves another one in between, the number
 * stays in the field, and the API refuses it instead of losing one of the two.
 */
type Typed = Record<string, { text: string; previousCount: number | null }>;

export function CountForm({ receipt, onAddItem, onCounted }: CountFormProps) {
  const form = useRef<HTMLFormElement>(null);
  const toast = useToast();
  const [typed, setTyped] = useState<Typed>({});
  const save = useReceiptStep(receipt.id, (input: CountReceiptInput) =>
    postStep(receipt.id, 'counts', input),
  );
  const refused = refusedCounts(save.error, save.variables);

  function enter({ sku, countedQuantity }: ReceiptLine, text: string) {
    setTyped(({ [sku.id]: before, ...others }) => {
      const { previousCount } = before ?? { previousCount: countedQuantity };
      const isAsBefore = previousCount === countedQuantity && text === savedText(countedQuantity);
      if (isAsBefore) return others;
      return { ...others, [sku.id]: { text, previousCount } };
    });
  }
  const showSaved = (skuIds: Iterable<string>) => {
    const done = new Set(skuIds);
    setTyped((current) =>
      Object.fromEntries(Object.entries(current).filter(([skuId]) => !done.has(skuId))),
    );
  };

  function send(then?: () => void) {
    if (!form.current?.reportValidity()) return;
    const lines = Object.entries(typed).map(([skuId, { text, previousCount }]) => ({
      skuId,
      countedQuantity: Number(text),
      previousCount,
    }));
    if (lines.length === 0) {
      if (then) then();
      else toast('These counts are saved already');
      return;
    }
    save.mutate(
      { lines },
      {
        onSuccess: () => {
          showSaved(lines.map(({ skuId }) => skuId));
          if (then) then();
          else toast('Counts saved');
        },
        // These show the other count now, and below it what this person had entered.
        onError: (error) => showSaved(refusedCounts(error, { lines }).keys()),
      },
    );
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
          {receipt.lines.map((line) => {
            const { sku, expectedQuantity, countedQuantity } = line;
            return (
              <TextField
                key={sku.id}
                label={`${sku.code}, ${sku.name}`}
                hint={
                  expectedQuantity === 0
                    ? 'Nobody announced this'
                    : `${formatCount(expectedQuantity)} expected`
                }
                type="number"
                inputMode="numeric"
                min={0}
                max={1_000_000}
                // A saved count can be corrected, not taken away.
                required={countedQuantity !== null}
                // What is typed while the counts are on their way would get lost.
                readOnly={save.isPending}
                value={typed[sku.id]?.text ?? savedText(countedQuantity)}
                onChange={(event) => enter(line, event.target.value)}
                error={
                  refused.has(sku.id)
                    ? `You entered ${refused.get(sku.id)}, but somebody else has counted this too`
                    : undefined
                }
              />
            );
          })}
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

const savedText = (count: number | null) => (count === null ? '' : String(count));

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

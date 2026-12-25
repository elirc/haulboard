import type { OrderDetail, OrderLine, PackOrderInput } from '@haulboard/contracts';
import { useState, type FormEvent } from 'react';
import { Button, Card, FormError, TextField } from '../../components';
import { formatCount } from '../../format';
import styles from './PackForm.module.css';
import { useOrderStep } from './use-order-step';

/** A package on the screen. The units are by item, as somebody typed them. */
interface Draft {
  id: number;
  units: Record<string, string>;
}

export function PackForm({ order }: { order: OrderDetail }) {
  const lines = order.lines.filter(({ pickedQuantity }) => pickedQuantity > 0);
  // Most orders fit into one box, so it starts with everything in the first.
  const [drafts, setDrafts] = useState<Draft[]>(() => [
    {
      id: 1,
      units: Object.fromEntries(
        lines.map(({ sku, pickedQuantity }) => [sku.id, String(pickedQuantity)]),
      ),
    },
  ]);
  const pack = useOrderStep<PackOrderInput>(order.id, 'pack');
  const problems = problemsOf(lines, drafts);

  const add = () =>
    setDrafts((current) => [...current, { id: (current.at(-1)?.id ?? 0) + 1, units: {} }]);
  const remove = (id: number) => setDrafts((current) => current.filter((draft) => draft.id !== id));
  const setUnits = (id: number, skuId: string, text: string) =>
    setDrafts((current) =>
      current.map((draft) =>
        draft.id === id ? { ...draft, units: { ...draft.units, [skuId]: text } } : draft,
      ),
    );

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pack.isPending || problems.length > 0) return;
    const form = new FormData(event.currentTarget);
    const packages = drafts.map((draft) => readPackage(draft, form));
    pack.mutate({ packages });
  }

  return (
    <form className={styles.form} onSubmit={submit}>
      <p>{whereTheGoodsAre(order)}</p>
      <FormError error={pack.error} />
      {drafts.map((draft, index) => (
        <Card
          key={draft.id}
          title={`Package ${index + 1}`}
          actions={
            drafts.length > 1 && (
              <Button
                variant="quiet"
                aria-label={`Remove package ${index + 1}`}
                onClick={() => remove(draft.id)}
              >
                Remove
              </Button>
            )
          }
        >
          <div className={styles.units}>
            {lines.map(({ sku, quantity, pickedQuantity }) => (
              <TextField
                key={sku.id}
                label={`${sku.code}, ${sku.name}`}
                hint={
                  pickedQuantity < quantity
                    ? `${formatCount(pickedQuantity)} picked, ${formatCount(quantity)} ordered`
                    : `${formatCount(pickedQuantity)} picked`
                }
                type="number"
                inputMode="numeric"
                min={0}
                max={pickedQuantity}
                value={draft.units[sku.id] ?? ''}
                onChange={(event) => setUnits(draft.id, sku.id, event.target.value)}
              />
            ))}
          </div>
          <div className={styles.sizes}>
            {/* As a scale and a tape measure show it. The API takes grams and millimetres. */}
            <TextField
              label="Weight in kg"
              name={`${draft.id} weight`}
              {...measure}
              min={0.001}
              max={2000}
              step={0.001}
            />
            <TextField label="Length in cm" name={`${draft.id} length`} {...measure} max={500} />
            <TextField label="Width in cm" name={`${draft.id} width`} {...measure} max={500} />
            <TextField label="Height in cm" name={`${draft.id} height`} {...measure} max={500} />
          </div>
        </Card>
      ))}
      {/* Always here, because screen readers only notice a change inside it. */}
      <div role="status" className={styles.problems}>
        {problems.map((problem) => (
          <p key={problem}>{problem}</p>
        ))}
      </div>
      <div className={styles.buttons}>
        <Button onClick={add}>Add a package</Button>
        <Button
          type="submit"
          variant="primary"
          busy={pack.isPending}
          disabled={problems.length > 0}
        >
          Everything is packed
        </Button>
      </div>
    </form>
  );
}

const measure = {
  type: 'number',
  inputMode: 'decimal',
  required: true,
  min: 0.1,
  step: 0.1,
} as const;

const unitsIn = ({ units }: Draft, skuId: string) => Number(units[skuId] ?? 0);

/** The API asks for exactly what was picked. This says it before somebody closes the box. */
function problemsOf(lines: readonly OrderLine[], drafts: readonly Draft[]): string[] {
  const different = lines.flatMap(({ sku, pickedQuantity }) => {
    const packed = drafts.reduce((sum, draft) => sum + unitsIn(draft, sku.id), 0);
    if (packed === pickedQuantity) return [];
    return [`${sku.code}: ${formatCount(pickedQuantity)} picked, ${formatCount(packed)} packed`];
  });
  const empty = drafts.flatMap((draft, index) =>
    lines.some(({ sku }) => unitsIn(draft, sku.id) > 0) ? [] : [`Package ${index + 1} is empty`],
  );
  return [...different, ...empty];
}

function readPackage(draft: Draft, form: FormData): PackOrderInput['packages'][number] {
  const read = (name: string, factor: number) =>
    Math.round(Number(form.get(`${draft.id} ${name}`)) * factor);
  return {
    weightGrams: read('weight', 1000),
    lengthMm: read('length', 10),
    widthMm: read('width', 10),
    heightMm: read('height', 10),
    lines: Object.keys(draft.units)
      .map((skuId) => ({ skuId, quantity: unitsIn(draft, skuId) }))
      .filter(({ quantity }) => quantity > 0),
  };
}

function whereTheGoodsAre({ picks = [] }: OrderDetail): string {
  const tables = new Set(picks.flatMap(({ packingBin }) => packingBin?.code ?? []));
  return `The goods are at ${[...tables].sort().join(' and ')}.`;
}

import type { ArriveReceiptInput, ReceiptDetail } from '@haulboard/contracts';
import { useId, type FormEvent } from 'react';
import { Button, Dialog, ErrorState, FormError, Loading, SelectField } from '../../components';
import { useBins } from './lookups';
import { postStep, useReceiptStep } from './use-receipt-step';

interface DockDialogProps {
  receipt: ReceiptDetail;
  onClose: () => void;
}

/** The goods are here, or they stand somewhere else than we wrote down. */
export function DockDialog({ receipt, onClose }: DockDialogProps) {
  const formId = useId();
  const docks = useBins(receipt.warehouse.id, 'dock');
  const arrive = useReceiptStep(receipt.id, (input: ArriveReceiptInput) =>
    postStep(receipt.id, 'arrive', input),
  );

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const dockBinId = String(new FormData(event.currentTarget).get('dock'));
    arrive.mutate({ dockBinId }, { onSuccess: onClose });
  }

  return (
    <Dialog
      title="Where are the goods?"
      busy={arrive.isPending}
      onClose={onClose}
      action={
        docks.data && (
          <Button type="submit" form={formId} variant="primary" busy={arrive.isPending}>
            Save dock
          </Button>
        )
      }
    >
      <FormError error={arrive.error} />
      {docks.isPending && <Loading />}
      {docks.error && <ErrorState error={docks.error} onRetry={() => docks.refetch()} />}
      {docks.data && (
        <form id={formId} onSubmit={submit}>
          <SelectField
            label="Dock"
            name="dock"
            required
            placeholder="Choose a dock"
            hint={docks.data.length === 0 ? 'This warehouse has no dock yet' : undefined}
            options={docks.data.map(({ id, code }) => ({ value: id, label: code }))}
            defaultValue={receipt.dockBin?.id ?? (docks.data.length === 1 ? docks.data[0]?.id : '')}
          />
        </form>
      )}
    </Dialog>
  );
}

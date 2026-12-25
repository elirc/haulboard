import type { ReceiptDetail, ReceiptLine } from '@haulboard/contracts';
import { Button, Dialog, FormError, useToast } from '../../components';
import { formatCount } from '../../format';
import { postStep, useReceiptStep } from './use-receipt-step';

interface CompleteDialogProps {
  receipt: ReceiptDetail;
  onClose: () => void;
}

export function CompleteDialog({ receipt, onClose }: CompleteDialogProps) {
  const toast = useToast();
  const complete = useReceiptStep(receipt.id, () => postStep(receipt.id, 'complete'));

  const uncounted = receipt.lines.filter((line) => line.countedQuantity === null);
  if (uncounted.length > 0) {
    return (
      <Dialog title="Some items are not counted yet" closeLabel="Go on counting" onClose={onClose}>
        <p>Count them first, and enter 0 for what did not come:</p>
        <ul>
          {uncounted.map(({ sku }) => (
            <li key={sku.id}>
              {sku.code}, {sku.name}
            </li>
          ))}
        </ul>
      </Dialog>
    );
  }

  const different = receipt.lines.filter((line) => line.difference !== 0);
  return (
    <Dialog
      title={`Complete ${receipt.reference}?`}
      description={
        <>
          <p>
            What you counted goes into stock at {receipt.dockBin?.code ?? 'the dock'}. After that,
            nobody can change the counts here.
          </p>
          {different.length === 0 ? (
            <p>Everything is as announced.</p>
          ) : (
            <>
              <p>The customer will see these differences:</p>
              <ul>
                {different.map((line) => (
                  <li key={line.sku.id}>
                    {line.sku.code}: {inWords(line)}
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      }
      busy={complete.isPending}
      onClose={onClose}
      action={
        <Button
          variant="primary"
          busy={complete.isPending}
          onClick={() =>
            complete.mutate(undefined, {
              onSuccess: () => {
                toast(`${receipt.reference} is completed`);
                onClose();
              },
            })
          }
        >
          Complete receipt
        </Button>
      }
    >
      <FormError error={complete.error} />
    </Dialog>
  );
}

function inWords({ expectedQuantity, countedQuantity, difference }: ReceiptLine): string {
  const counted = `${formatCount(countedQuantity ?? 0)} came`;
  if (expectedQuantity === 0) return `${counted}, nobody announced it`;
  const amount = formatCount(Math.abs(difference ?? 0));
  return `${counted}, ${amount} ${(difference ?? 0) < 0 ? 'missing' : 'too many'}`;
}

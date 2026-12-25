import {
  canCancel,
  CANCELLATION_FEE_CENTS,
  type CancelShipmentInput,
  type Role,
  type ShipmentDetail,
} from '@haulboard/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId, type FormEvent } from 'react';
import { api } from '../../api/client';
import {
  Button,
  Dialog,
  FormError,
  shipmentStatusLabel,
  TextField,
  useToast,
} from '../../components';
import { formatMoney } from '../../format';
import { useCurrentUser } from '../../session/session';

/** A dispatcher still can, but the goods may already be with the carrier. */
export const CONTACT_US =
  'There is a problem with this shipment. Contact us if you want to cancel it.';

interface CancelDialogProps {
  shipment: ShipmentDetail;
  onClose: () => void;
}

export function CancelDialog({ shipment, onClose }: CancelDialogProps) {
  const formId = useId();
  const { role } = useCurrentUser();
  const client = useQueryClient();
  const toast = useToast();
  const cancel = useMutation({
    mutationFn: (input: CancelShipmentInput) =>
      api.post<ShipmentDetail>(`/api/shipments/${shipment.id}/cancel`, input),
    onSuccess: (cancelled) => {
      client.setQueryData(['/api/shipments', shipment.id], cancelled);
      toast(`${shipment.reference} is cancelled`);
      onClose();
    },
    // After a refusal too: the shipment has probably moved on since this page was loaded.
    onSettled: () => {
      void client.invalidateQueries({ queryKey: ['/api/shipments'] });
      void client.invalidateQueries({ queryKey: ['/api/exceptions'] });
    },
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const reason = String(new FormData(event.currentTarget).get('reason')).trim();
    cancel.mutate({ reason: reason || undefined });
  }

  if (!canCancel(shipment.status, role)) {
    return (
      <Dialog title={`Cancel ${shipment.reference}?`} closeLabel="Close" onClose={onClose}>
        <p role="alert">{whyNot(shipment, role)}</p>
      </Dialog>
    );
  }

  const fee = feeNote(shipment, role);
  return (
    <Dialog
      title={`Cancel ${shipment.reference}?`}
      description={
        <>
          <p>This cannot be undone. To send the goods after all, create a new shipment.</p>
          {fee && <p>{fee}</p>}
        </>
      }
      closeLabel="Keep it"
      busy={cancel.isPending}
      onClose={onClose}
      action={
        <Button type="submit" form={formId} variant="danger" busy={cancel.isPending}>
          Cancel shipment
        </Button>
      }
    >
      <FormError error={cancel.error} />
      <form id={formId} onSubmit={submit}>
        <TextField
          label="Reason (optional)"
          name="reason"
          maxLength={500}
          hint="It appears in the timeline"
        />
      </form>
    </Dialog>
  );
}

function whyNot({ status }: ShipmentDetail, role: Role): string {
  if (status === 'cancelled') return 'This shipment is cancelled.';
  if (status === 'exception' && role === 'customer') return CONTACT_US;
  return `Too late. The status of this shipment is "${shipmentStatusLabel(status)}" by now.`;
}

/**
 * The same rule as in billing: a customer pays when a leg has a tracking number, because
 * then its label is bought. We buy it soon after the booking, so say it before that too.
 */
function feeNote({ legs, status, currency }: ShipmentDetail, role: Role): string | null {
  if (role !== 'customer') return null;
  const fee = formatMoney(CANCELLATION_FEE_CENTS, currency);
  if (legs.some(({ trackingNumber }) => trackingNumber !== null)) {
    return `The label for this shipment is already bought, so cancelling costs ${fee}.`;
  }
  if (status !== 'booked') return null;
  return `Cancelling is free until the label is bought. After that it costs ${fee}.`;
}

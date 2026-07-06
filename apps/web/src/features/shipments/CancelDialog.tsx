import type { CancelShipmentInput, ShipmentDetail } from '@haulboard/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId, type FormEvent } from 'react';
import { api } from '../../api/client';
import { Button, Dialog, FormError, TextField, useToast } from '../../components';

interface CancelDialogProps {
  shipment: ShipmentDetail;
  onClose: () => void;
}

export function CancelDialog({ shipment, onClose }: CancelDialogProps) {
  const formId = useId();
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
    onSettled: () => void client.invalidateQueries({ queryKey: ['/api/shipments'] }),
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const reason = String(new FormData(event.currentTarget).get('reason')).trim();
    cancel.mutate({ reason: reason || undefined });
  }

  return (
    <Dialog
      title={`Cancel ${shipment.reference}?`}
      closeLabel="Keep it"
      onClose={onClose}
      action={
        <Button type="submit" form={formId} variant="danger" busy={cancel.isPending}>
          Cancel shipment
        </Button>
      }
    >
      <p>This cannot be undone. To send the goods after all, create a new shipment.</p>
      <FormError error={cancel.error} />
      <form id={formId} onSubmit={submit}>
        <TextField
          label="Reason (optional)"
          name="reason"
          maxLength={500}
          hint="It appears in the history"
        />
      </form>
    </Dialog>
  );
}

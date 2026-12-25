import type { ReportProblemInput, ShipmentDetail } from '@haulboard/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId, type FormEvent } from 'react';
import { api } from '../../api/client';
import { fieldErrors } from '../../api/errors';
import { Button, Dialog, FormError, TextField, useToast } from '../../components';

interface ProblemDialogProps {
  shipment: ShipmentDetail;
  onClose: () => void;
}

/** For what no carrier or driver reported, such as a call from the receiver. */
export function ProblemDialog({ shipment, onClose }: ProblemDialogProps) {
  const formId = useId();
  const client = useQueryClient();
  const toast = useToast();
  const wasDelivered = shipment.status === 'delivered';
  const report = useMutation({
    mutationFn: (input: ReportProblemInput) =>
      api.post<ShipmentDetail>(`/api/shipments/${shipment.id}/exceptions`, input),
    onSuccess: (now) => {
      client.setQueryData(['/api/shipments', shipment.id], now);
      toast(
        wasDelivered
          ? `${shipment.reference} is open again`
          : `The problem with ${shipment.reference} is reported`,
      );
      onClose();
    },
    onSettled: () => {
      void client.invalidateQueries({ queryKey: ['/api/shipments'] });
      void client.invalidateQueries({ queryKey: ['/api/exceptions'] });
    },
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    report.mutate({ reason: String(new FormData(event.currentTarget).get('reason')) });
  }

  return (
    <Dialog
      title={wasDelivered ? `Reopen ${shipment.reference}?` : `Problem with ${shipment.reference}`}
      description={
        wasDelivered
          ? 'The shipment no longer counts as delivered, until the problem is solved.'
          : 'It waits in the exceptions until somebody solves the problem, or the carrier goes on.'
      }
      busy={report.isPending}
      onClose={onClose}
      action={
        <Button type="submit" form={formId} variant="primary" busy={report.isPending}>
          {wasDelivered ? 'Reopen' : 'Report'}
        </Button>
      }
    >
      <FormError error={report.error} />
      <form id={formId} onSubmit={submit}>
        <TextField
          label="What went wrong"
          name="reason"
          maxLength={500}
          required
          hint="The customer reads this, word for word"
          error={fieldErrors(report.error).reason}
        />
      </form>
    </Dialog>
  );
}

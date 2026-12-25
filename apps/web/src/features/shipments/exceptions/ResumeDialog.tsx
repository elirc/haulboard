import type { ExceptionDetail, ShipmentStatus } from '@haulboard/contracts';
import { api } from '../../../api/client';
import { Button, Dialog, FormError, shipmentStatusLabel, useToast } from '../../../components';
import { useExceptionChange } from './use-exception';

interface ResumeDialogProps {
  exception: ExceptionDetail;
  resumesTo: ShipmentStatus;
  onClose: () => void;
}

export function ResumeDialog({ exception, resumesTo, onClose }: ResumeDialogProps) {
  const toast = useToast();
  const resume = useExceptionChange(
    exception.id,
    (path) => api.post(`${path}/resume`),
    ({ shipment }) => {
      toast(`${shipment.reference} goes on`);
      onClose();
    },
  );

  return (
    <Dialog
      title="Is the problem solved?"
      description={
        resumesTo === 'booked'
          ? 'Nobody has picked up the goods yet, so the shipment waits for its pickup again.'
          : `The status of the shipment becomes "${shipmentStatusLabel(resumesTo)}" again.`
      }
      closeLabel="Not yet"
      busy={resume.isPending}
      onClose={onClose}
      action={
        <Button variant="primary" busy={resume.isPending} onClick={() => resume.mutate()}>
          Resume shipment
        </Button>
      }
    >
      <FormError error={resume.error} />
    </Dialog>
  );
}

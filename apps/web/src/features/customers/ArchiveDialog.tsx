import type { SavedAddress } from '@haulboard/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/client';
import { Button, Dialog, FormError, useToast } from '../../components';

interface ArchiveDialogProps {
  path: string;
  address: SavedAddress;
  onClose: () => void;
}

export function ArchiveDialog({ path, address, onClose }: ArchiveDialogProps) {
  const client = useQueryClient();
  const toast = useToast();
  const archive = useMutation({
    mutationFn: () => api.post<void>(`${path}/${address.id}/archive`),
    onSuccess: () => {
      toast(`${address.label} is archived`);
      onClose();
    },
    onSettled: () => void client.invalidateQueries({ queryKey: [path] }),
  });

  return (
    <Dialog
      title={`Archive ${address.label}?`}
      description="You can no longer pick it for new shipments. Existing shipments keep it."
      closeLabel="Keep it"
      busy={archive.isPending}
      onClose={onClose}
      action={
        <Button variant="danger" busy={archive.isPending} onClick={() => archive.mutate()}>
          Archive address
        </Button>
      }
    >
      <FormError error={archive.error} />
    </Dialog>
  );
}

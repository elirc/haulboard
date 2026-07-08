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
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: [path] });
      toast(`${address.label} is archived`);
      onClose();
    },
  });

  return (
    <Dialog
      title={`Archive ${address.label}?`}
      closeLabel="Keep it"
      onClose={onClose}
      action={
        <Button variant="danger" busy={archive.isPending} onClick={() => archive.mutate()}>
          Archive address
        </Button>
      }
    >
      <p>You can no longer pick it for new shipments. Existing shipments keep it.</p>
      <FormError error={archive.error} />
    </Dialog>
  );
}

import type { ShipmentDetail, TrackingLink, TrackingLinkState } from '@haulboard/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef } from 'react';
import { api } from '../../api/client';
import {
  Button,
  Dialog,
  ErrorState,
  FormError,
  Loading,
  TextField,
  useToast,
} from '../../components';

interface TrackingLinkDialogProps {
  shipment: ShipmentDetail;
  onClose: () => void;
}

/** Makes, copies and turns off the link that shows a shipment to people without a login. */
export function TrackingLinkDialog({ shipment, onClose }: TrackingLinkDialogProps) {
  const path = `/api/shipments/${shipment.id}/tracking-link`;
  const queryKey = ['/api/shipments', shipment.id, 'tracking-link'];
  const field = useRef<HTMLInputElement>(null);
  const client = useQueryClient();
  const toast = useToast();

  const state = useQuery({
    queryKey,
    queryFn: ({ signal }) => api.get<TrackingLinkState>(path, { signal }),
  });
  const show = (link: TrackingLink | null) =>
    client.setQueryData<TrackingLinkState>(queryKey, { link });
  const create = useMutation({ mutationFn: () => api.post<TrackingLink>(path), onSuccess: show });
  const turnOff = useMutation({
    mutationFn: () => api.delete<void>(path),
    onSuccess: () => {
      show(null);
      toast('The link no longer works');
    },
  });

  const link = state.data?.link;
  const busy = create.isPending || turnOff.isPending;

  async function copy(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      toast('Link copied');
    } catch {
      field.current?.select();
      toast('Your browser did not let us copy the link. It is selected, so you can copy it.');
    }
  }

  return (
    <Dialog
      title={`Tracking link for ${shipment.reference}`}
      description={
        <p>
          Anybody with the link can follow this shipment without signing in. They see the cities,
          the dates and the status, but no names and no addresses.
        </p>
      }
      closeLabel="Close"
      busy={busy}
      onClose={onClose}
      action={
        link ? (
          <>
            <Button variant="danger" busy={busy} onClick={() => turnOff.mutate()}>
              Turn off
            </Button>
            <Button variant="primary" onClick={() => void copy(link.url)}>
              Copy link
            </Button>
          </>
        ) : (
          state.data && (
            <Button variant="primary" busy={busy} onClick={() => create.mutate()}>
              Create link
            </Button>
          )
        )
      }
    >
      <FormError error={create.error ?? turnOff.error} />
      {state.isPending && <Loading />}
      {!state.data && state.error && (
        <ErrorState error={state.error} onRetry={() => state.refetch()} />
      )}
      {link && (
        <>
          <TextField ref={field} label="Link" value={link.url} readOnly />
          <p>
            Turn it off when it got into the wrong hands. That cannot be undone: the next link has
            another address.
          </p>
        </>
      )}
    </Dialog>
  );
}

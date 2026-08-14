import type { ShipmentDetail, TrackingLink, TrackingLinkState } from '@haulboard/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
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
  const [turningOff, setTurningOff] = useState(false);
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
      setTurningOff(false);
      toast('The link no longer works');
    },
  });

  const link = state.data?.link;

  async function copy(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      toast('Link copied');
    } catch {
      field.current?.select();
      toast('Your browser did not let us copy the link. It is selected, so you can copy it.');
    }
  }

  // A dialog of its own, so that the focus goes to "Keep it" and the question is read out.
  if (turningOff) {
    return (
      <Dialog
        key="turn-off"
        title="Turn off this link?"
        description={
          <p>
            It stops working for everybody who has it. That cannot be undone: the next link has
            another address.
          </p>
        }
        closeLabel="Keep it"
        busy={turnOff.isPending}
        onClose={() => setTurningOff(false)}
        action={
          <Button variant="danger" busy={turnOff.isPending} onClick={() => turnOff.mutate()}>
            Turn off
          </Button>
        }
      >
        <FormError error={turnOff.error} />
      </Dialog>
    );
  }

  return (
    <Dialog
      key="link"
      title={`Tracking link for ${shipment.reference}`}
      description={
        <p>
          Anybody with the link can follow this shipment without signing in. They see the cities,
          the dates and the status, but no names and no addresses.
        </p>
      }
      closeLabel="Close"
      busy={create.isPending}
      onClose={onClose}
      action={
        link ? (
          <>
            <Button
              onClick={() => {
                turnOff.reset();
                setTurningOff(true);
              }}
            >
              Turn off
            </Button>
            <Button variant="primary" onClick={() => void copy(link.url)}>
              Copy link
            </Button>
          </>
        ) : (
          state.data && (
            <Button variant="primary" busy={create.isPending} onClick={() => create.mutate()}>
              Create link
            </Button>
          )
        )
      }
    >
      <FormError error={create.error} />
      {state.isPending && <Loading />}
      {!state.data && state.error && (
        <ErrorState error={state.error} onRetry={() => state.refetch()} />
      )}
      {link && (
        <>
          <TextField ref={field} label="Link" value={link.url} readOnly />
          <p>
            It works until 90 days after the delivery. Turn it off when it got into the wrong hands.
          </p>
        </>
      )}
    </Dialog>
  );
}

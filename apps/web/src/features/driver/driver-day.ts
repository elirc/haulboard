import type { DriverDay, DriverRoute, DriverStop } from '@haulboard/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef } from 'react';
import { api } from '../../api/client';
import { repeat } from '../../api/query-client';
import { preparePhoto } from './photo';

const PATH = '/api/driver/routes';
/** Two pictures can take a while over a weak connection. */
const UPLOAD_TIMEOUT_MS = 120_000;

/**
 * The routes of today with all their stops. Both pages read it, so there is one request.
 *
 * It is loaded again whenever the driver comes back to the page or to the phone. It does not
 * poll, because a phone that somebody left in a van would stay signed in.
 */
export function useDriverDay() {
  return useQuery({
    queryKey: [PATH],
    queryFn: ({ signal }) => api.get<DriverDay>(PATH, { signal }),
  });
}

interface StepInput {
  recipientName?: string;
  reason?: string;
  photo?: File | null;
  signature?: Blob | null;
}

export type Step = ReturnType<typeof useStep>;

/**
 * One step at a stop. The API does each step once, however often it is asked, so a phone
 * with a bad connection may simply ask again. While the phone is offline the step waits,
 * and goes out by itself afterwards, also when the driver has moved on to another page.
 */
export function useStep(stop: DriverStop, name: 'arrive' | 'complete' | 'fail') {
  const client = useQueryClient();
  const firstTap = useRef<string>(undefined);
  const { mutate, error, isPending, isPaused } = useMutation({
    mutationFn: (input: StepInput & { occurredAt: string }) =>
      send(`/api/driver/stops/${stop.id}/${name}`, input),
    retry: repeat,
    onSuccess: async (route) => {
      // An answer that is still on its way does not know about this step yet.
      await client.cancelQueries({ queryKey: [PATH] });
      client.setQueryData<DriverDay>(
        [PATH],
        (day) => day && { routes: day.routes.map((one) => (one.id === route.id ? route : one)) },
      );
    },
    // After a refusal, what the page shows is probably out of date.
    onError: () => void client.invalidateQueries({ queryKey: [PATH] }),
  });

  /** `onDone` only runs while the page is still open. */
  function start(input: StepInput = {}, onDone?: () => void) {
    // It happened at the first tap, even when the third one gets through.
    firstTap.current ??= new Date().toISOString();
    mutate({ ...input, occurredAt: firstTap.current }, { onSuccess: onDone });
  }
  return { start, error, isPending, isPaused };
}

async function send(
  path: string,
  { photo, signature, ...fields }: StepInput & { occurredAt: string },
): Promise<DriverRoute> {
  if (!photo && !signature) return api.post<DriverRoute>(path, fields, { repeatable: true });

  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) {
    if (value !== undefined) form.set(name, value);
  }
  if (photo) form.set('photo', await preparePhoto(photo), 'photo.jpg');
  if (signature) form.set('signature', signature, 'signature.png');
  return api.post<DriverRoute>(path, form, { repeatable: true, timeoutMs: UPLOAD_TIMEOUT_MS });
}

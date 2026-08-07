import {
  isOpenStop,
  type DriverDay,
  type DriverRoute,
  type DriverStop,
} from '@haulboard/contracts';
import { useMutation, useMutationState, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { api, RequestError } from '../../api/client';
import { errorMessage } from '../../api/errors';
import { useToast } from '../../components';
import { inOrder, isSignedIn, recheckSession, useCurrentUser } from '../../session/session';
import { preparePhoto } from './photo';
import { pickupOf } from './stop-words';

const PATH = '/api/driver/routes';
const STEPS = ['driver-steps'];
/** Two pictures can take a while over a weak connection. */
const UPLOAD_TIMEOUT_MS = 120_000;
/** With the waits in between, a broken server has three to five minutes to come back. */
const TRIES_AFTER_A_FAULT = 10;
const SIGN_IN = 'Sign in again to send this';

type StepName = 'arrive' | 'complete' | 'fail';

interface StepInput {
  recipientName?: string;
  reason?: string;
  photo?: File | null;
  signature?: Blob | null;
}
interface Report extends StepInput {
  stopId: string;
  name: StepName;
  occurredAt: string;
}

/** A stop as the driver left it, also when the API has not heard of that yet. */
export type Stop = DriverStop & { isWaiting?: boolean };
export type Route = Omit<DriverRoute, 'stops'> & { stops: Stop[] };

/**
 * The routes of today with all their stops. Both pages read it, so there is one request.
 *
 * It is loaded again whenever the driver comes back to the page or to the phone. It does not
 * poll, because a phone that somebody left in a van would stay signed in.
 */
export function useDriverDay() {
  const { data, isPending, isFetching, error, refetch } = useQuery({
    queryKey: [PATH],
    queryFn: ({ signal }) => api.get<DriverDay>(PATH, { signal }),
  });
  const reports = useMutationState({
    filters: { mutationKey: STEPS, status: 'pending' },
    select: ({ state }) => ({
      ...(state.variables as Report),
      // Most steps take a moment. Only speak of waiting when it is more than that.
      isWaiting: state.isPaused || state.failureCount > 0,
    }),
  });
  const routes = data?.routes.map((route) => withReports(route, reports));
  return { routes, isPending, isFetching, error, refetch };
}

type OpenReport = Report & { isWaiting: boolean };

function withReports(route: DriverRoute, reports: OpenReport[]): Route {
  const stops = route.stops.map((stop) => {
    const pickup = pickupOf(route, stop);
    return reports.reduce<Stop>((current, report) => {
      if (report.stopId === stop.id) return afterReport(current, report);
      if (report.stopId !== pickup?.id || report.name !== 'fail') return current;
      // Without the goods there is nothing to deliver, so the API closes both.
      return afterReport(current, { ...report, reason: 'The goods were not picked up' });
    }, stop);
  });
  return { ...route, stops };
}

function afterReport(stop: Stop, report: OpenReport): Stop {
  if (!isOpenStop(stop.status)) return stop;
  const { name, occurredAt, recipientName = null, reason = null, isWaiting } = report;
  if (name === 'arrive') {
    if (stop.status === 'arrived') return stop;
    return { ...stop, status: 'arrived', arrivedAt: occurredAt, isWaiting };
  }
  const status = name === 'complete' ? 'completed' : 'failed';
  const finishedAt = occurredAt;
  return { ...stop, status, finishedAt, recipientName, failureReason: reason, isWaiting };
}

export type Step = ReturnType<typeof useStep>;

/**
 * One step at a stop. The API does each step once, however often it is asked. So a step waits
 * while the phone has no connection, and goes out by itself afterwards, also when the driver
 * has moved on to another page. Only closing Haulboard loses it.
 */
export function useStep(stop: Stop, name: StepName) {
  const client = useQueryClient();
  const { id: userId } = useCurrentUser();
  const toast = useToast();
  const firstTap = useRef<string>(undefined);
  const faults = useRef(0);
  const isPageOpen = useRef(false);
  useEffect(() => {
    isPageOpen.current = true;
    return () => {
      isPageOpen.current = false;
    };
  }, []);

  const { mutate, error, isPending, isPaused, failureCount } = useMutation({
    mutationKey: STEPS,
    scope: inOrder(userId),
    retry: (_failures, error) => {
      if (isUnanswered(error)) return true;
      if (!isFault(error)) return false;
      // The count of TanStack Query also has the tries that nobody answered.
      faults.current += 1;
      return faults.current <= TRIES_AFTER_A_FAULT;
    },
    mutationFn: async (report: Report) => {
      // Never send the work of one driver in the name of another. It waits for its own.
      if (!isSignedIn(client, userId)) throw new RequestError(SIGN_IN, 401, 'unauthorized');
      try {
        return await send(report);
      } catch (error) {
        // We try again after this, so nothing else tells the app that the session is over.
        if (isUnauthorized(error)) recheckSession(client);
        throw error;
      }
    },
    onSuccess: async (route) => {
      // An answer that is still on its way does not know about this step yet.
      await client.cancelQueries({ queryKey: [PATH] });
      client.setQueryData<DriverDay>(
        [PATH],
        (day) => day && { routes: day.routes.map((one) => (one.id === route.id ? route : one)) },
      );
    },
    onError: (error) => {
      // What the page shows is probably out of date.
      void client.invalidateQueries({ queryKey: [PATH] });
      // An arrival that got lost does not matter once the stop is done.
      if (!isPageOpen.current && name !== 'arrive') {
        toast(`Stop ${stop.position} was not saved. ${errorMessage(error)}`, 'error');
      }
    },
  });

  /** `onDone` only runs while the page is still open. */
  function start(input: StepInput = {}, onDone?: () => void) {
    // It happened at the first tap, even when the third one gets through.
    firstTap.current ??= new Date().toISOString();
    faults.current = 0;
    const report = { ...input, stopId: stop.id, name, occurredAt: firstTap.current };
    mutate(report, { onSuccess: onDone });
  }
  const isWaiting = isPending && (isPaused || failureCount > 0);
  return { name, start, error, isPending, isWaiting };
}

const statusOf = (error: unknown) => (error instanceof RequestError ? error.status : undefined);
const isUnauthorized = (error: unknown) => statusOf(error) === 401;
const isFault = (error: unknown) => (statusOf(error) ?? 0) >= 500;

/**
 * Without an answer we go on for as long as it takes. The same after a 401: a session ends
 * after half an hour on the road, and the step goes out when the driver has signed in again.
 */
const isUnanswered = (error: unknown) => statusOf(error) === null || isUnauthorized(error);

async function send({ stopId, name, photo, signature, ...fields }: Report): Promise<DriverRoute> {
  const path = `/api/driver/stops/${stopId}/${name}`;
  if (!photo && !signature) return api.post<DriverRoute>(path, fields, { repeatable: true });

  const form = new FormData();
  for (const [field, value] of Object.entries(fields)) {
    if (value !== undefined) form.set(field, value);
  }
  if (photo) form.set('photo', await preparePhoto(photo), 'photo.jpg');
  if (signature) form.set('signature', signature, 'signature.png');
  return api.post<DriverRoute>(path, form, { repeatable: true, timeoutMs: UPLOAD_TIMEOUT_MS });
}

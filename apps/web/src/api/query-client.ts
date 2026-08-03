import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query';
import { recheckSession } from '../session/session';
import { RequestError } from './client';

const RETRIES = 2;

export function createQueryClient(): QueryClient {
  // Any answer of 401 may mean that the session ended, whichever page asked.
  const onError = (error: unknown) => {
    if (error instanceof RequestError && error.status === 401) recheckSession(client);
  };
  const client: QueryClient = new QueryClient({
    queryCache: new QueryCache({ onError }),
    mutationCache: new MutationCache({ onError }),
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        retry: repeat,
      },
      // Writes are not repeated by themselves: the first one may have gone through. Where the
      // API makes a repeat harmless, as for the steps of a driver, pass `retry: repeat`.
      mutations: { retry: false },
    },
  });
  return client;
}

/** For `retry`: a few more tries, as long as there is hope. */
export const repeat = (failures: number, error: unknown): boolean =>
  failures < RETRIES && mayRecover(error);

/**
 * A lost connection or a server fault may pass, a refusal stays a refusal. A timeout is
 * not repeated: people have waited long enough, and a slow API needs less work, not more.
 */
function mayRecover(error: unknown): boolean {
  return error instanceof RequestError && (error.code === 'network' || (error.status ?? 0) >= 500);
}

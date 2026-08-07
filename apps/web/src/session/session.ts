import type { CurrentUser, LoginInput } from '@haulboard/contracts';
import {
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';
import { api, RequestError } from '../api/client';

/** Who is signed in. Without a user, it says what happened to the last session, if any. */
export type Session =
  | { user: CurrentUser }
  | { user: null; ended: 'signed-out' | 'expired' | null; lastUserId: string | null };

const SESSION_KEY = ['session'];

const sessionQuery = queryOptions({
  queryKey: SESSION_KEY,
  queryFn: async ({ client, signal }): Promise<Session> => {
    try {
      const { user } = await api.get<{ user: CurrentUser }>('/api/auth/me', { signal });
      forgetPreviousUser(client, user);
      return { user };
    } catch (error) {
      if (!(error instanceof RequestError) || error.status !== 401) throw error;
      const before = client.getQueryData<Session>(SESSION_KEY);
      forgetPreviousUser(client, null);
      if (before?.user) return { user: null, ended: 'expired', lastUserId: before.user.id };
      return before ?? { user: null, ended: null, lastUserId: null };
    }
  },
});

export function useSession() {
  return useQuery(sessionQuery);
}

/** The person using the page. Every page inside the shell has one. */
export function useCurrentUser(): CurrentUser {
  const user = useSession().data?.user;
  if (!user) throw new Error('useCurrentUser() needs a signed-in user');
  return user;
}

export function useSignIn() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: LoginInput) => api.post<{ user: CurrentUser }>('/api/auth/login', input),
    onSuccess: ({ user }) => setSession(client, { user }),
  });
}

/**
 * The `scope` for writes that can wait for a connection. The writes of one person go out one
 * after the other, in the order in which they were made. Signing out is one of them, so it
 * does not overtake work that is still waiting.
 */
export const inOrder = (userId: string) => ({ id: `work of ${userId}` });

/** For work that waits: devices are shared, so somebody else may have signed in by now. */
export const isSignedIn = (client: QueryClient, userId: string): boolean =>
  signedInId(client) === userId;

const signedInId = (client: QueryClient) => client.getQueryData<Session>(SESSION_KEY)?.user?.id;

export function useSignOut() {
  const client = useQueryClient();
  const userId = signedInId(client);
  return useMutation({
    scope: userId ? inOrder(userId) : undefined,
    mutationFn: () => api.post<void>('/api/auth/logout'),
    onSuccess: () => setSession(client, { user: null, ended: 'signed-out', lastUserId: null }),
  });
}

/** After a 401: ask the API whether the session is really over. */
export function recheckSession(client: QueryClient): void {
  const session = client.getQueryData<Session>(SESSION_KEY);
  if (session?.user) void client.invalidateQueries({ queryKey: SESSION_KEY });
}

async function setSession(client: QueryClient, session: Session): Promise<void> {
  // The answer to a check that is still under way is about the session before this one.
  await client.cancelQueries({ queryKey: SESSION_KEY });
  forgetPreviousUser(client, session.user);
  client.setQueryData(SESSION_KEY, session);
}

/** Devices are shared, so nothing loaded for one person may show up for the next. */
function forgetPreviousUser(client: QueryClient, next: CurrentUser | null): void {
  const previous = client.getQueryData<Session>(SESSION_KEY)?.user;
  if (previous && previous.id !== next?.id) {
    client.removeQueries({ predicate: ({ queryKey }) => queryKey[0] !== SESSION_KEY[0] });
  }
}

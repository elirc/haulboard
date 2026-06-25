import type { CurrentUser, LoginInput } from '@haulboard/contracts';
import {
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';
import { api, RequestError } from '../api/client';

/** Who is signed in. Without a user, `ended` says what happened to the last session, if any. */
export type Session =
  { user: CurrentUser } | { user: null; ended: 'signed-out' | 'expired' | null };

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
      if (before?.user) return { user: null, ended: 'expired' };
      return before ?? { user: null, ended: null };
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
    onSuccess: ({ user }) => {
      forgetPreviousUser(client, user);
      client.setQueryData<Session>(SESSION_KEY, { user });
    },
  });
}

export function useSignOut() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<void>('/api/auth/logout'),
    onSuccess: () => {
      forgetPreviousUser(client, null);
      client.setQueryData<Session>(SESSION_KEY, { user: null, ended: 'signed-out' });
    },
  });
}

/** After a 401: ask the API whether the session is really over. */
export function recheckSession(client: QueryClient): void {
  const session = client.getQueryData<Session>(SESSION_KEY);
  if (session?.user) void client.invalidateQueries({ queryKey: SESSION_KEY });
}

/** Devices are shared, so nothing loaded for one person may show up for the next. */
function forgetPreviousUser(client: QueryClient, next: CurrentUser | null): void {
  const previous = client.getQueryData<Session>(SESSION_KEY)?.user;
  if (previous && previous.id !== next?.id) {
    client.removeQueries({ predicate: ({ queryKey }) => queryKey[0] !== SESSION_KEY[0] });
  }
}

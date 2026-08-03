import type { CurrentUser, Role } from '@haulboard/contracts';

interface FakeAnswer {
  status?: number;
  body?: unknown;
  headers?: Record<string, string>;
}
interface FakeRequest {
  query: URLSearchParams;
  /** What was sent as JSON, or the FormData itself. */
  body: unknown;
  headers: Headers;
}
type FakeRoutes = Record<string, (request: FakeRequest) => FakeAnswer | Promise<FakeAnswer>>;

/**
 * Stands in for the API. Routes are keyed by method and path:
 *
 *     const calls = fakeApi({ 'GET /api/shipments': () => ({ body: { items: [], nextCursor: null } }) });
 *
 * A route may return a promise, to answer late. The result is the list of calls so far,
 * newest last, such as `GET /api/shipments`.
 */
export function fakeApi(routes: FakeRoutes): string[] {
  const calls: string[] = [];
  globalThis.fetch = async (input: string | URL | Request, init?: RequestInit) => {
    init?.signal?.throwIfAborted();
    const url = new URL(String(input), 'http://localhost');
    const key = `${init?.method ?? 'GET'} ${url.pathname}`;
    calls.push(key);

    const answer = await routes[key]?.({
      query: url.searchParams,
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : init?.body,
      headers: new Headers(init?.headers),
    });
    init?.signal?.throwIfAborted();
    const {
      status = 200,
      body,
      headers,
    } = answer ?? failure(501, 'no_fake', `The test has no answer for ${key}`);
    const text = typeof body === 'string' ? body : JSON.stringify(body);
    return new Response(text ?? null, { status, headers });
  };
  return calls;
}

export function failure(
  status: number,
  code: string,
  message: string,
  details?: unknown,
): FakeAnswer {
  return { status, body: { error: { code, message, details, requestId: 'req_test' } } };
}

export const unauthorized = () => failure(401, 'unauthorized', 'Sign in to continue');

export function person(role: Role, name = `Test ${role}`): CurrentUser {
  const customerId = role === 'customer' ? 'customer-1' : null;
  return { id: `user-${name}`, email: `${role}@test.example`, name, role, customerId };
}

/** The `/api/auth` routes, with a session that a test can start and end. */
export function fakeAuth(signedIn: CurrentUser | null, signsInAs = signedIn) {
  const session = {
    user: signedIn,
    /** Who the next sign-in is for. */
    signsInAs,
  };
  const routes = {
    'GET /api/auth/me': () => (session.user ? { body: { user: session.user } } : unauthorized()),
    'POST /api/auth/login': () => {
      session.user = session.signsInAs;
      return { body: { user: session.user } };
    },
    'POST /api/auth/logout': () => {
      session.user = null;
      return { status: 204 };
    },
  } satisfies FakeRoutes;
  return Object.assign(session, { routes });
}

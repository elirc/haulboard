import type { ApiError } from '@haulboard/contracts';

/** Longer than any answer we expect, short enough that nobody waits on a dead connection. */
const TIMEOUT_MS = 30_000;

/** Every failed call to the API ends up as one of these. */
export class RequestError extends Error {
  override readonly name = 'RequestError';

  constructor(
    message: string,
    /** HTTP status, or null when no answer arrived. */
    readonly status: number | null,
    /** The API's own code, or `network`, `timeout` or `bad_answer`. */
    readonly code: string,
    /** Finds the request in the API logs. */
    readonly requestId: string | null = null,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

type QueryValue = string | number | boolean | null | undefined;

export interface RequestOptions {
  /** Empty values are left out. */
  query?: Record<string, QueryValue>;
  /** Pass the signal from TanStack Query, so that a page you left stops loading. */
  signal?: AbortSignal;
  headers?: Record<string, string>;
  /** Doing it again does no harm, so after a timeout people may simply try again. */
  repeatable?: boolean;
  /** For uploads, which can take longer. */
  timeoutMs?: number;
}

/**
 * The result type is up to the caller. Take it from `@haulboard/contracts`. A body is sent
 * as JSON, or as a form with files when it is a `FormData`.
 */
export const api = {
  get<T>(path: string, options?: RequestOptions) {
    return request<T>('GET', path, undefined, options);
  },
  post<T>(path: string, body?: unknown, options?: RequestOptions) {
    return request<T>('POST', path, body, options);
  },
  put<T>(path: string, body?: unknown, options?: RequestOptions) {
    return request<T>('PUT', path, body, options);
  },
  patch<T>(path: string, body?: unknown, options?: RequestOptions) {
    return request<T>('PATCH', path, body, options);
  },
  delete<T>(path: string, options?: RequestOptions) {
    return request<T>('DELETE', path, undefined, options);
  },
};

async function request<T>(
  method: string,
  path: string,
  body: unknown,
  options: RequestOptions = {},
): Promise<T> {
  const { query, signal, headers, timeoutMs = TIMEOUT_MS } = options;
  const timeout = AbortSignal.timeout(timeoutMs);
  const init: RequestInit = {
    method,
    headers: { Accept: 'application/json', ...headers },
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  };
  if (body instanceof FormData) {
    init.body = body; // The browser adds the content type itself.
  } else if (body !== undefined) {
    init.headers = { ...init.headers, 'Content-Type': 'application/json' };
    init.body = JSON.stringify(body);
  }

  let response: Response;
  let text: string;
  try {
    response = await fetch(withQuery(path, query), init);
    text = await response.text();
  } catch (error) {
    if (signal?.aborted) throw error; // The caller gave up. That is not a failure.
    throw noAnswer(timeout.aborted, options.repeatable ?? method === 'GET');
  }

  const answer = parse(text);
  if (!response.ok) throw toRequestError(response, answer);
  if (answer === INVALID) {
    throw new RequestError(
      'The server sent an answer we could not read',
      response.status,
      'bad_answer',
      response.headers.get('X-Request-Id'),
    );
  }
  return answer as T;
}

function withQuery(path: string, query: RequestOptions['query'] = {}): string {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== '') params.set(name, String(value));
  }
  const search = params.toString();
  return search ? `${path}?${search}` : path;
}

const INVALID = Symbol('not JSON');

function parse(text: string): unknown {
  if (text === '') return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return INVALID;
  }
}

function toRequestError(response: Response, answer: unknown): RequestError {
  const requestId = response.headers.get('X-Request-Id');
  if (isApiError(answer)) {
    const { code, message, details } = answer.error;
    return new RequestError(
      message,
      response.status,
      code,
      answer.error.requestId ?? requestId,
      details,
    );
  }
  // Something in front of the API answered. A 5xx is nginx while the API restarts. A 4xx is
  // about the request, such as 413 for a file that is too large, and will not pass.
  const message =
    response.status >= 500
      ? 'Haulboard is not available right now. Try again in a moment.'
      : `The server refused this request (${response.status})`;
  return new RequestError(message, response.status, 'bad_answer', requestId);
}

function isApiError(answer: unknown): answer is ApiError {
  if (typeof answer !== 'object' || answer === null || !('error' in answer)) return false;
  const { error } = answer;
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    typeof error.code === 'string' &&
    'message' in error &&
    typeof error.message === 'string'
  );
}

function noAnswer(timedOut: boolean, repeatable: boolean): RequestError {
  if (!timedOut) {
    const message = 'Could not reach the server. Check your connection and try again.';
    return new RequestError(message, null, 'network');
  }
  // The server may still finish the work, so do not invite people to repeat a write.
  const next = repeatable
    ? 'Try again.'
    : 'Check whether your change was saved before you try again.';
  return new RequestError(`The server took too long to answer. ${next}`, null, 'timeout');
}

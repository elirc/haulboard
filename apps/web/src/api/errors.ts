import { RequestError } from './client';

/** Text for the person at the screen. Unexpected errors keep their details to themselves. */
export function errorMessage(error: unknown): string {
  return error instanceof RequestError ? error.message : 'Something went wrong';
}

/**
 * The API's messages by field name, for the `error` of a TextField or SelectField:
 * `{ email: 'Invalid email address' }`. Empty when the error is not about fields.
 */
export function fieldErrors(error: unknown): Partial<Record<string, string>> {
  if (!(error instanceof RequestError) || !Array.isArray(error.details)) return {};
  const messages: Record<string, string> = {};
  for (const problem of error.details as { path?: unknown; message?: unknown }[]) {
    if (typeof problem?.path !== 'string' || typeof problem.message !== 'string') continue;
    messages[problem.path] ??= problem.message;
  }
  return messages;
}

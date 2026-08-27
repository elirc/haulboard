import type { NextFunction, Request, Response } from 'express';
import { DomainError } from './errors';

/** The body is broken, too large, or in an encoding that we do not read. */
export class UnreadableBodyError extends DomainError {
  constructor(status: number) {
    super(status, 'invalid_body', 'The request body could not be read');
  }
}

/**
 * Has to come right after the body parsers. Nest makes an exception of its own from every
 * SyntaxError that reaches it, and then nobody can tell that it was the body.
 */
export function nameBodyErrors(
  error: unknown,
  _req: Request,
  _res: Response,
  next: NextFunction,
): void {
  next(isBodyParserError(error) ? new UnreadableBodyError(error.status) : error);
}

export function isBodyParserError(error: unknown): error is { status: number; type: string } {
  return (
    typeof error === 'object' &&
    error !== null &&
    'type' in error &&
    'status' in error &&
    typeof error.status === 'number' &&
    error.status >= 400 &&
    error.status < 500
  );
}

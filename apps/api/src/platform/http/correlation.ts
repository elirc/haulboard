import { AsyncLocalStorage } from 'node:async_hooks';
import { randomBytes } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

const storage = new AsyncLocalStorage<{ correlationId: string }>();

export function correlationId(): string | null {
  return storage.getStore()?.correlationId ?? null;
}

export function runWithCorrelation<T>(id: string, work: () => T): T {
  return storage.run({ correlationId: id }, work);
}

/** Gives every request an id, returned as `X-Request-Id` and copied to logs and events. */
export function correlationMiddleware(req: Request, res: Response, next: NextFunction): void {
  const incoming = req.header('x-request-id');
  const id =
    incoming && /^[\w-]{4,64}$/.test(incoming) ? incoming : `req_${randomBytes(8).toString('hex')}`;
  res.setHeader('X-Request-Id', id);
  runWithCorrelation(id, next);
}

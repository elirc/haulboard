import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import { InvalidInputError } from '../../platform/http/errors';

/**
 * Like `@Body()`, and refuses a body that is not JSON. The parser skips most other types.
 * Where the body is optional, the request would then go on as if there were none, and what
 * the customer wrote would be lost without a word.
 */
export const JsonBody = createParamDecorator(
  (_data: unknown, context: ExecutionContext): unknown => {
    const request = context.switchToHttp().getRequest<Request>();
    if (hasBody(request) && !request.is('application/json')) {
      throw new InvalidInputError('The body has to be JSON', [
        { path: 'Content-Type', message: 'Has to be application/json' },
      ]);
    }
    return request.body;
  },
);

function hasBody({ headers }: Request): boolean {
  return headers['transfer-encoding'] !== undefined || Number(headers['content-length'] ?? 0) > 0;
}

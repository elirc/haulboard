import type { ApiScope } from '@haulboard/contracts';
import {
  applyDecorators,
  Injectable,
  SetMetadata,
  UseGuards,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Response } from 'express';
import { Public, type AuthenticatedRequest } from '../../platform/auth/decorators';
import { ForbiddenError, RateLimitedError, UnauthorizedError } from '../../platform/http/errors';
import { RateLimiter } from '../../platform/rate-limit/rate-limiter';
import { ApiKeysService } from './api-keys.service';

const SCOPE_KEY = 'haulboard:api-scope';

/** For each key. With full pages, that is 12,000 shipments a minute. */
const LIMIT = { limit: 120, windowMs: 60 * 1000 };

/**
 * For a route of the public API: it needs a key with this scope, and a session does not
 * count. Put it on every method. A method without it asks for a session, like the rest.
 */
export const ApiKeyAuth = (scope: ApiScope) =>
  applyDecorators(Public(), SetMetadata(SCOPE_KEY, scope), UseGuards(ApiKeyGuard));

@Injectable()
export class ApiKeyGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly keys: ApiKeysService,
    private readonly limiter: RateLimiter,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const res = context.switchToHttp().getResponse<Response>();

    const [, sent] = /^Bearer +(\S+)$/i.exec(req.header('authorization') ?? '') ?? [];
    const key = sent ? await this.keys.resolve(sent) : null;
    if (!key) {
      res.setHeader('WWW-Authenticate', 'Bearer');
      throw new UnauthorizedError('Send an API key that is valid, as a bearer token');
    }

    // Before the scope is checked, so that a request that we refuse counts as well.
    const { allowed, remaining, resetMs } = await this.limiter.hit(`api-key:${key.id}`, LIMIT);
    const resetSeconds = Math.ceil(resetMs / 1000);
    res.setHeader('RateLimit-Limit', LIMIT.limit);
    res.setHeader('RateLimit-Remaining', remaining);
    res.setHeader('RateLimit-Reset', resetSeconds);
    if (!allowed) throw new RateLimitedError(resetSeconds, 'Too many requests with this API key');

    const scope = this.reflector.get<ApiScope>(SCOPE_KEY, context.getHandler());
    if (!key.scopes.includes(scope)) {
      throw new ForbiddenError(`This API key does not have the scope "${scope}"`);
    }

    req.auth = {
      kind: 'api_key',
      actorId: key.id,
      role: 'customer',
      customerId: key.customerId,
      ip: req.ip ?? null,
    };
    return true;
  }
}

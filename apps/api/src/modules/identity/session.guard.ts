import type { Role } from '@haulboard/contracts';
import { Inject, Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { APP_CONFIG, type AppConfig } from '../../config/config';
import { PUBLIC_KEY, ROLES_KEY, type AuthenticatedRequest } from '../../platform/auth/decorators';
import { ForbiddenError, UnauthorizedError } from '../../platform/http/errors';
import { SessionsService } from './sessions.service';

export const SESSION_COOKIE = 'hb_session';
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** Runs on every route. A route is private unless it is marked `@Public()`. */
@Injectable()
export class SessionGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly sessions: SessionsService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    // Before the public check, because sign-in and sign-out change the session too.
    this.checkOrigin(req);
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC_KEY, targets)) return true;

    const token: unknown = req.cookies?.[SESSION_COOKIE];
    const user = typeof token === 'string' ? await this.sessions.resolve(token) : null;
    if (!user) throw new UnauthorizedError();
    req.auth = {
      kind: 'user',
      actorId: user.id,
      role: user.role,
      customerId: user.customerId,
      ip: req.ip ?? null,
    };

    const roles = this.reflector.getAllAndOverride<Role[]>(ROLES_KEY, targets);
    if (roles && user.role !== 'admin' && !roles.includes(user.role)) throw new ForbiddenError();
    return true;
  }

  /** Second line of defence against CSRF, next to SameSite=Lax. */
  private checkOrigin(req: AuthenticatedRequest): void {
    const origin = req.header('origin');
    if (SAFE_METHODS.has(req.method) || !origin) return;
    if (origin !== this.config.WEB_ORIGIN) throw new ForbiddenError('Unexpected origin');
  }
}

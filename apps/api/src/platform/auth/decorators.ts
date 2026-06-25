import type { Role } from '@haulboard/contracts';
import { createParamDecorator, SetMetadata, type ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import { UnauthorizedError } from '../http/errors';
import type { AuthContext } from './auth-context';

export const PUBLIC_KEY = 'haulboard:public';
export const ROLES_KEY = 'haulboard:roles';

/** No session needed. Everything else needs one. */
export const Public = () => SetMetadata(PUBLIC_KEY, true);

/** Only these roles. `admin` always passes. */
export const Roles = (...roles: Role[]) => SetMetadata(ROLES_KEY, roles);

export interface AuthenticatedRequest extends Request {
  auth?: AuthContext;
}

/** The caller, as a controller parameter: `@Auth() auth: AuthContext`. */
export const Auth = createParamDecorator((_: unknown, context: ExecutionContext): AuthContext => {
  const { auth } = context.switchToHttp().getRequest<AuthenticatedRequest>();
  if (!auth) throw new UnauthorizedError();
  return auth;
});

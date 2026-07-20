import type { ChangePasswordInput, SetPasswordInput } from '@haulboard/contracts';
import { hashPassword, verifyPassword } from '@haulboard/db';
import { Inject, Injectable } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../../config/config';
import { AuditService } from '../../platform/audit/audit.service';
import type { AuthContext } from '../../platform/auth/auth-context';
import { ConflictError, InvalidInputError } from '../../platform/http/errors';
import { PrismaService, type Tx } from '../../platform/prisma/prisma.service';
import { PasswordGuard } from './password-guard';
import { SessionsService } from './sessions.service';
import { hashToken, newToken } from './tokens';

export const LINK_LIFETIME_HOURS = 72;

export interface SetPasswordLink {
  setPasswordUrl: string;
  expiresAt: string;
}

/**
 * How people get and change their password. Whoever writes to a user here locks the
 * user row first and the token or the sessions after it, so that two changes wait
 * for each other instead of deadlocking.
 */
@Injectable()
export class PasswordsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionsService,
    private readonly guard: PasswordGuard,
    private readonly audit: AuditService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /**
   * A link to choose a password. It replaces an earlier one, so only the newest works.
   * `createdById` is the admin who will see it.
   */
  async createLink(tx: Tx, userId: string, createdById: string): Promise<SetPasswordLink> {
    const token = newToken();
    const expiresAt = new Date(Date.now() + LINK_LIFETIME_HOURS * 60 * 60 * 1000);
    const data = { tokenHash: hashToken(token), createdById, expiresAt };
    await tx.passwordToken.upsert({
      where: { userId },
      create: { userId, ...data },
      update: data,
    });
    return {
      // Browsers do not send the part after "#", so the token stays out of server logs.
      setPasswordUrl: `${this.config.WEB_ORIGIN}/set-password#token=${token}`,
      expiresAt: expiresAt.toISOString(),
    };
  }

  /**
   * Ends the unused links that this admin made for others. They may have kept a copy,
   * and an invitation for a new admin would let them back in.
   */
  async endLinksFrom(tx: Tx, createdById: string): Promise<void> {
    await tx.passwordToken.deleteMany({ where: { createdById } });
  }

  async setWithLink({ token, password }: SetPasswordInput, ip: string | null): Promise<void> {
    const tokenHash = hashToken(token);
    // Looked up before hashing: strangers should not make us do expensive work.
    const link = await this.prisma.client.passwordToken.findUnique({ where: { tokenHash } });
    if (!link || link.expiresAt <= new Date()) throw deadLink();
    const passwordHash = await hashPassword(password);

    await this.prisma.transaction(async (tx) => {
      const user = await tx.user.update({ where: { id: link.userId }, data: { passwordHash } });
      // This is what makes the link work once: of two requests, only one deletes the row.
      const { count } = await tx.passwordToken.deleteMany({ where: { tokenHash } });
      if (count === 0) throw deadLink();
      await this.sessions.endAllForUser(user.id, tx);
      const { id: actorId, role, customerId } = user;
      await this.audit.record(
        { kind: 'user', actorId, role, customerId, ip },
        { action: 'user.password_set', entity: { type: 'user', id: user.id }, customerId },
        tx,
      );
    });
  }

  /** Ends every session of the caller and returns the token of a new one. */
  async change(auth: AuthContext, input: ChangePasswordInput): Promise<string> {
    const user = await this.prisma.client.user.findUniqueOrThrow({ where: { id: auth.actorId } });
    const correct = await this.guard.run(user.email, auth.ip ?? null, async () =>
      (await verifyPassword(input.currentPassword, user.passwordHash ?? '')) ? true : null,
    );
    if (!correct) {
      throw new InvalidInputError('The current password is not correct', [
        { path: 'currentPassword', message: 'Not correct' },
      ]);
    }
    const passwordHash = await hashPassword(input.newPassword);

    return this.prisma.transaction(async (tx) => {
      // The password we checked may be gone by now, for example because an admin reset it.
      const { count } = await tx.user.updateMany({
        where: { id: user.id, passwordHash: user.passwordHash, disabledAt: null },
        data: { passwordHash },
      });
      if (count === 0) throw new ConflictError('Your password was just changed. Sign in again');
      await this.sessions.endAllForUser(user.id, tx);
      await this.audit.record(
        auth,
        {
          action: 'user.password_changed',
          entity: { type: 'user', id: user.id },
          customerId: user.customerId,
        },
        tx,
      );
      return this.sessions.start(user.id, tx);
    });
  }
}

function deadLink(): InvalidInputError {
  return new InvalidInputError('This link has expired or was used before. Ask for a new one', [
    { path: 'token', message: 'Expired or used' },
  ]);
}

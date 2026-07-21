import type {
  ChangeRoleInput,
  InviteUserInput,
  Page,
  SetPasswordInvitation,
  UserQuery,
  UserState,
  UserSummary,
} from '@haulboard/contracts';
import { Prisma, type User } from '@haulboard/db';
import { Injectable } from '@nestjs/common';
import { AuditService } from '../../platform/audit/audit.service';
import type { AuthContext } from '../../platform/auth/auth-context';
import {
  ConflictError,
  ForbiddenError,
  InvalidInputError,
  NotFoundError,
} from '../../platform/http/errors';
import { afterCursor, toPage } from '../../platform/http/pagination';
import { PrismaService, type Tx } from '../../platform/prisma/prisma.service';
import { MessagesService } from '../messages/messages.service';
import { LINK_REASONS, passwordEmail, type LinkReason } from './password-emails';
import { PasswordsService, type SetPasswordLink } from './passwords.service';
import { SessionsService } from './sessions.service';

const STATE_FILTERS: Record<UserState, Prisma.UserWhereInput> = {
  pending: { disabledAt: null, passwordHash: null },
  active: { disabledAt: null, passwordHash: { not: null } },
  disabled: { disabledAt: { not: null } },
};

/** User administration, for admins. Every change is audited. */
@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionsService,
    private readonly passwords: PasswordsService,
    private readonly messages: MessagesService,
    private readonly audit: AuditService,
  ) {}

  async list({ q, role, state, customerId, limit, cursor }: UserQuery): Promise<Page<UserSummary>> {
    const contains = { contains: q, mode: 'insensitive' as const };
    const rows = await this.prisma.client.user.findMany({
      where: {
        role,
        customerId,
        ...(state && STATE_FILTERS[state]),
        ...(q && { OR: [{ name: contains }, { email: contains }] }),
        ...afterCursor(cursor),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    });
    const page = toPage(rows, limit);
    return { ...page, items: page.items.map(toSummary) };
  }

  async get(id: string): Promise<UserSummary> {
    const user = await this.prisma.client.user.findUnique({ where: { id } });
    if (!user) throw new NotFoundError('User');
    return toSummary(user);
  }

  async invite(auth: AuthContext, input: InviteUserInput): Promise<SetPasswordInvitation> {
    try {
      return await this.prisma.transaction(async (tx) => {
        await this.lockAdmins(tx, auth);
        const user = await tx.user.create({ data: input });
        const link = await this.sendLink(tx, auth, user, 'user.invited');
        await this.record(tx, auth, 'user.invited', user, { email: user.email, role: user.role });
        return { user: toSummary(user), ...link };
      });
    } catch (error) {
      if (isDatabaseError(error, 'P2002')) {
        throw new ConflictError('There is already a user with this email', 'email_taken');
      }
      if (isDatabaseError(error, 'P2003')) {
        throw new InvalidInputError('Some fields are not valid', [
          { path: 'customerId', message: 'There is no such customer account' },
        ]);
      }
      throw error;
    }
  }

  async changeRole(auth: AuthContext, id: string, { role }: ChangeRoleInput): Promise<UserSummary> {
    return this.prisma.transaction(async (tx) => {
      const { user, isLastAdmin } = await this.lock(tx, auth, id);
      if (user.role === 'customer') {
        throw new ConflictError('A customer login cannot become a staff login', 'customer_login');
      }
      if (user.role === role) return toSummary(user);
      if (isLastAdmin) throw lastAdmin();
      const updated = await tx.user.update({ where: { id }, data: { role } });
      await this.passwords.endLinksFrom(tx, id);
      await this.sessions.endAllForUser(id, tx);
      await this.record(tx, auth, 'user.role_changed', updated, { from: user.role, to: role });
      return toSummary(updated);
    });
  }

  /**
   * Signs the user out everywhere and ends the links they could come back with. A
   * second login that an admin made for themselves and already used stays. The audit
   * log shows it: `user.invited` by this actor.
   */
  async disable(auth: AuthContext, id: string): Promise<UserSummary> {
    return this.prisma.transaction(async (tx) => {
      const { user, isLastAdmin } = await this.lock(tx, auth, id);
      if (user.disabledAt) return toSummary(user);
      if (isLastAdmin) throw lastAdmin();
      const updated = await tx.user.update({ where: { id }, data: { disabledAt: new Date() } });
      await tx.passwordToken.deleteMany({ where: { userId: id } });
      await this.messages.withdraw(tx, { userId: id });
      await this.passwords.endLinksFrom(tx, id);
      await this.sessions.endAllForUser(id, tx);
      await this.record(tx, auth, 'user.disabled', updated);
      return toSummary(updated);
    });
  }

  /** The old password works again. Someone who never had one needs a new link. */
  async enable(auth: AuthContext, id: string): Promise<UserSummary> {
    return this.prisma.transaction(async (tx) => {
      const { user } = await this.lock(tx, auth, id);
      if (!user.disabledAt) return toSummary(user);
      const updated = await tx.user.update({ where: { id }, data: { disabledAt: null } });
      await this.record(tx, auth, 'user.enabled', updated);
      return toSummary(updated);
    });
  }

  /**
   * The old password stops working at once, because a reset may mean that somebody
   * else knows it. Also the way to send a new link to a user who is still pending.
   */
  async resetPassword(auth: AuthContext, id: string): Promise<SetPasswordInvitation> {
    return this.prisma.transaction(async (tx) => {
      const { user, isLastAdmin } = await this.lock(tx, auth, id);
      if (user.disabledAt) throw new ConflictError('Enable this user first', 'user_disabled');
      if (isLastAdmin) throw lastAdmin();
      const updated = await tx.user.update({ where: { id }, data: { passwordHash: null } });
      await this.passwords.endLinksFrom(tx, id);
      const link = await this.sendLink(tx, auth, updated, 'user.password_reset');
      await this.sessions.endAllForUser(id, tx);
      await this.record(tx, auth, 'user.password_reset', updated);
      return { user: toSummary(updated), ...link };
    });
  }

  /**
   * The user gets the link by email. An older email that still waits is taken back, because
   * its link no longer works. The admin sees the link as well, for as long as we send no
   * real email.
   */
  private async sendLink(
    tx: Tx,
    auth: AuthContext,
    user: User,
    reason: LinkReason,
  ): Promise<SetPasswordLink> {
    const link = await this.passwords.createLink(tx, user.id, auth.actorId);
    await this.messages.withdraw(tx, { userId: user.id, templates: LINK_REASONS });
    await this.messages.queue(tx, [passwordEmail(user, link, reason)]);
    return link;
  }

  private async lock(
    tx: Tx,
    auth: AuthContext,
    id: string,
  ): Promise<{ user: User; isLastAdmin: boolean }> {
    const admins = await this.lockAdmins(tx, auth, id);
    const user = await tx.user.findUnique({ where: { id } });
    if (!user) throw new NotFoundError('User');
    return { user, isLastAdmin: admins.length === 1 && admins[0] === id };
  }

  /**
   * Locks every admin who can sign in, and the user who is about to change. Admins
   * then take turns. If the caller lost their rights while they waited, they are
   * refused: an invitation that was already running must not outlive its admin.
   * The fixed order prevents deadlocks.
   */
  private async lockAdmins(
    tx: Tx,
    auth: AuthContext,
    userId: string | null = null,
  ): Promise<string[]> {
    const locked = await tx.$queryRaw<{ id: string; canAdmin: boolean }[]>`
      SELECT id, (role = 'admin' AND disabled_at IS NULL AND password_hash IS NOT NULL) AS "canAdmin"
      FROM users
      WHERE id = ${userId}::uuid
         OR (role = 'admin' AND disabled_at IS NULL AND password_hash IS NOT NULL)
      ORDER BY id
      FOR NO KEY UPDATE`;
    const admins = locked.filter((row) => row.canAdmin).map((row) => row.id);
    if (!admins.includes(auth.actorId)) throw new ForbiddenError();
    return admins;
  }

  private async record(
    tx: Tx,
    auth: AuthContext,
    action: string,
    user: User,
    details?: Record<string, unknown>,
  ): Promise<void> {
    const entity = { type: 'user', id: user.id };
    await this.audit.record(auth, { action, entity, customerId: user.customerId, details }, tx);
  }
}

function toSummary(user: User): UserSummary {
  const { id, email, name, role, customerId } = user;
  const state = user.disabledAt ? 'disabled' : user.passwordHash ? 'active' : 'pending';
  return { id, email, name, role, customerId, state, createdAt: user.createdAt.toISOString() };
}

function lastAdmin(): ConflictError {
  return new ConflictError('This is the last admin who can sign in', 'last_admin');
}

function isDatabaseError(error: unknown, code: string): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === code;
}

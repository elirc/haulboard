import type { CurrentUser, Role } from '@haulboard/contracts';
import { verifyPassword } from '@haulboard/db';
import { Injectable } from '@nestjs/common';
import { UnauthorizedError } from '../../platform/http/errors';
import { PrismaService, type Tx } from '../../platform/prisma/prisma.service';
import { PasswordGuard } from './password-guard';
import { hashToken, newToken } from './tokens';

const HOUR = 60 * 60 * 1000;
export const SESSION_LIFETIME_MS = 12 * HOUR;

/** Shared devices sign out sooner. See ADR 0004. */
const IDLE_LIMIT_MS: Partial<Record<Role, number>> = {
  driver: HOUR / 2,
  warehouse: HOUR / 2,
};

/** How stale `last_seen_at` may get before we write it again. */
const TOUCH_INTERVAL_MS = 60 * 1000;

/** Checked when there is no password to check, so every case takes about the same time. */
const DUMMY_HASH = `scrypt$${Buffer.alloc(16).toString('base64')}$${Buffer.alloc(64).toString('base64')}`;

export interface NewSession {
  token: string;
  user: CurrentUser;
}

@Injectable()
export class SessionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly guard: PasswordGuard,
  ) {}

  /** Raises the same error for a wrong password, an unknown email and a disabled user. */
  async login(email: string, password: string, ip: string | null): Promise<NewSession> {
    const session = await this.guard.run(email, ip, () => this.tryLogin(email, password));
    if (!session) throw new UnauthorizedError('Email or password is not correct');
    return session;
  }

  private async tryLogin(email: string, password: string): Promise<NewSession | null> {
    const user = await this.prisma.client.user.findUnique({ where: { email } });
    const passwordOk = await verifyPassword(password, user?.passwordHash ?? DUMMY_HASH);
    if (!user || !passwordOk || user.disabledAt) return null;

    return this.prisma.transaction(async (tx) => {
      // Checking a password takes a while, and an admin may reset it meanwhile. The
      // lock waits for such a change, so an old password cannot start a session after it.
      const unchanged = await tx.$queryRaw<unknown[]>`
        SELECT id FROM users
        WHERE id = ${user.id}::uuid
          AND password_hash = ${user.passwordHash}
          AND disabled_at IS NULL
        FOR SHARE`;
      if (unchanged.length === 0) return null;
      return { token: await this.start(user.id, tx), user: toCurrentUser(user) };
    });
  }

  /** Returns the token for the cookie. */
  async start(userId: string, tx: Tx): Promise<string> {
    const token = newToken();
    const expiresAt = new Date(Date.now() + SESSION_LIFETIME_MS);
    await tx.session.create({ data: { tokenHash: hashToken(token), userId, expiresAt } });
    return token;
  }

  /** The user behind a session token, or null if the session has ended. */
  async resolve(token: string, now = new Date()): Promise<CurrentUser | null> {
    const session = await this.prisma.client.session.findUnique({
      where: { tokenHash: hashToken(token) },
      include: { user: true },
    });
    if (!session || session.expiresAt <= now || session.user.disabledAt) return null;

    const idleMs = now.getTime() - session.lastSeenAt.getTime();
    const idleLimit = IDLE_LIMIT_MS[session.user.role];
    if (idleLimit && idleMs > idleLimit) return null;

    if (idleMs > TOUCH_INTERVAL_MS) {
      await this.prisma.client.session.updateMany({
        where: { id: session.id },
        data: { lastSeenAt: now },
      });
    }
    return toCurrentUser(session.user);
  }

  async logout(token: string): Promise<void> {
    await this.prisma.client.session.deleteMany({ where: { tokenHash: hashToken(token) } });
  }

  /** Pass the transaction that changes the role or the password. See ADR 0004. */
  async endAllForUser(userId: string, tx: Tx): Promise<void> {
    await tx.session.deleteMany({ where: { userId } });
  }
}

function toCurrentUser(user: CurrentUser): CurrentUser {
  const { id, email, name, role, customerId } = user;
  return { id, email, name, role, customerId };
}

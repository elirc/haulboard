import type { CurrentUser, Role } from '@haulboard/contracts';
import { verifyPassword } from '@haulboard/db';
import { Injectable } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { UnauthorizedError } from '../../platform/http/errors';
import { PrismaService } from '../../platform/prisma/prisma.service';

const HOUR = 60 * 60 * 1000;
export const SESSION_LIFETIME_MS = 12 * HOUR;

/** Shared devices sign out sooner. See ADR 0004. */
const IDLE_LIMIT_MS: Partial<Record<Role, number>> = {
  driver: HOUR / 2,
  warehouse: HOUR / 2,
};

/** How stale `last_seen_at` may get before we write it again. */
const TOUCH_INTERVAL_MS = 60 * 1000;

/** Checked when the email is unknown, so both cases take about the same time. */
const DUMMY_HASH = `scrypt$${Buffer.alloc(16).toString('base64')}$${Buffer.alloc(64).toString('base64')}`;

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

@Injectable()
export class SessionsService {
  constructor(private readonly prisma: PrismaService) {}

  async login(email: string, password: string): Promise<{ token: string; user: CurrentUser }> {
    const user = await this.prisma.client.user.findUnique({ where: { email } });
    const passwordOk = await verifyPassword(password, user?.passwordHash ?? DUMMY_HASH);
    if (!user || !passwordOk || user.disabledAt) {
      throw new UnauthorizedError('Email or password is not correct');
    }

    const token = randomBytes(32).toString('base64url');
    await this.prisma.client.session.create({
      data: {
        tokenHash: hashToken(token),
        userId: user.id,
        expiresAt: new Date(Date.now() + SESSION_LIFETIME_MS),
      },
    });
    return { token, user: toCurrentUser(user) };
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

  async endAllForUser(userId: string): Promise<void> {
    await this.prisma.client.session.deleteMany({ where: { userId } });
  }
}

function toCurrentUser(user: CurrentUser): CurrentUser {
  const { id, email, name, role, customerId } = user;
  return { id, email, name, role, customerId };
}

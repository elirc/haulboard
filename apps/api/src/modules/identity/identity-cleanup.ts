import { Injectable, type OnModuleInit } from '@nestjs/common';
import { Housekeeping } from '../../platform/housekeeping/housekeeping';
import { PrismaService } from '../../platform/prisma/prisma.service';

/** Sessions and set-password links stop working when they expire. This removes the rows. */
@Injectable()
export class IdentityCleanup implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly housekeeping: Housekeeping,
  ) {}

  onModuleInit(): void {
    this.housekeeping.register({
      table: 'sessions',
      deleteBatch: (now, limit) => this.deleteSessions(now.toISOString(), limit),
    });
    this.housekeeping.register({
      table: 'password_tokens',
      deleteBatch: (now, limit) => this.deletePasswordTokens(now.toISOString(), limit),
    });
  }

  private deleteSessions(now: string, limit: number): Promise<number> {
    return this.prisma.client.$executeRaw`
      WITH old AS MATERIALIZED (
        SELECT id FROM sessions
        WHERE expires_at <= ${now}::timestamptz
        LIMIT ${limit}
        FOR UPDATE SKIP LOCKED
      )
      DELETE FROM sessions USING old WHERE sessions.id = old.id`;
  }

  /** The lock matters here: a new link for the same user replaces the old one in this row. */
  private deletePasswordTokens(now: string, limit: number): Promise<number> {
    return this.prisma.client.$executeRaw`
      WITH old AS MATERIALIZED (
        SELECT user_id FROM password_tokens
        WHERE expires_at <= ${now}::timestamptz
        LIMIT ${limit}
        FOR UPDATE SKIP LOCKED
      )
      DELETE FROM password_tokens USING old WHERE password_tokens.user_id = old.user_id`;
  }
}

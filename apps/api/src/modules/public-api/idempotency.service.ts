import { IDEMPOTENCY_KEY_HEADER } from '@haulboard/contracts';
import { Prisma } from '@haulboard/db';
import {
  createParamDecorator,
  Injectable,
  type ExecutionContext,
  type OnModuleInit,
} from '@nestjs/common';
import type { Request } from 'express';
import { createHash } from 'node:crypto';
import { DAY_MS, Housekeeping } from '../../platform/housekeeping/housekeeping';
import { ConflictError, InvalidInputError } from '../../platform/http/errors';
import { PrismaService, type Tx } from '../../platform/prisma/prisma.service';

/** Long enough for a system that stood still over a weekend. docs/public-api.md promises it. */
const KEEP_MS = 7 * DAY_MS;

export const KEY_FORMAT = /^[\x21-\x7e]{1,100}$/;

/** The `Idempotency-Key` header. A request without one is refused. */
export const IdempotencyKey = createParamDecorator(
  (_data: unknown, context: ExecutionContext): string => {
    const key = context.switchToHttp().getRequest<Request>().header(IDEMPOTENCY_KEY_HEADER);
    if (key && KEY_FORMAT.test(key)) return key;
    const message = 'Send 1 to 100 letters, digits or signs without spaces, such as a new UUID';
    throw new InvalidInputError(`This request needs a header ${IDEMPOTENCY_KEY_HEADER}`, [
      { path: IDEMPOTENCY_KEY_HEADER, message },
    ]);
  },
);

/** Lets a customer repeat a request when the answer got lost, without doing the work twice. */
@Injectable()
export class IdempotencyService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly housekeeping: Housekeeping,
  ) {}

  onModuleInit(): void {
    this.housekeeping.register({
      table: 'idempotency_keys',
      deleteBatch: (now, limit) => this.deleteOld(new Date(now.getTime() - KEEP_MS), limit),
    });
  }

  /**
   * Runs `work` for the first request with this key, and gives every repeat the same answer.
   * The key belongs to the account, so it also counts when the next try uses another API key.
   *
   * The key, the work and the answer are one transaction. When two requests arrive together,
   * the second insert waits until the first transaction has ended, and then finds the
   * answer. When the work fails, the key is free again. So `work` has to use the `tx`, and
   * must not call another system.
   */
  async once<T extends object>(
    customerId: string,
    key: string,
    request: { operation: string; input: object },
    work: (tx: Tx) => Promise<T>,
  ): Promise<T> {
    const requestHash = createHash('sha256').update(JSON.stringify(request)).digest('hex');
    const where = { customerId_key: { customerId, key } };
    return this.prisma.transaction(async (tx) => {
      const { count } = await tx.idempotencyKey.createMany({
        data: [{ customerId, key, requestHash }],
        skipDuplicates: true,
      });
      if (count === 0) {
        const first = await tx.idempotencyKey.findUniqueOrThrow({ where });
        if (first.requestHash === requestHash) return first.answer as unknown as T;
        throw new ConflictError(
          'This Idempotency-Key was already used for another request',
          'idempotency_key_reused',
        );
      }
      const answer = await work(tx);
      await tx.idempotencyKey.update({ where, data: { answer: answer as Prisma.JsonObject } });
      return answer;
    });
  }

  private deleteOld(before: Date, limit: number): Promise<number> {
    return this.prisma.client.$executeRaw`
      WITH old AS MATERIALIZED (
        SELECT customer_id, key FROM idempotency_keys
        WHERE created_at < ${before.toISOString()}::timestamptz
        ORDER BY created_at
        LIMIT ${limit}
        FOR UPDATE SKIP LOCKED
      )
      DELETE FROM idempotency_keys USING old
      WHERE idempotency_keys.customer_id = old.customer_id AND idempotency_keys.key = old.key`;
  }
}

import type { OffsetPageQuery } from '@haulboard/contracts';
import type { Payment, Prisma } from '@haulboard/db';
import { Injectable } from '@nestjs/common';
import { PrismaService, type Tx } from '../../platform/prisma/prisma.service';
import type { PaymentResult } from './payment-provider';

export type NewPayment = Pick<
  Payment,
  'invoiceId' | 'amountCents' | 'idempotencyKey' | 'cardToken' | 'nextTryAt'
>;

const withInvoice = {
  invoice: { select: { number: true, currency: true } },
} satisfies Prisma.PaymentInclude;
export type DuePayment = Prisma.PaymentGetPayload<{ include: typeof withInvoice }>;

/** Reads and writes `payments`. */
@Injectable()
export class PaymentsRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** Latest first. */
  async findPage(
    invoiceId: string,
    { page, pageSize }: OffsetPageQuery,
  ): Promise<{ rows: Payment[]; total: number }> {
    const where = { invoiceId };
    const [rows, total] = await Promise.all([
      this.prisma.client.payment.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.client.payment.count({ where }),
    ]);
    return { rows, total };
  }

  findByKey(invoiceId: string, idempotencyKey: string, tx: Tx): Promise<Payment | null> {
    return tx.payment.findUnique({
      where: { invoiceId_idempotencyKey: { invoiceId, idempotencyKey } },
    });
  }

  create(payment: NewPayment, tx: Tx): Promise<Payment> {
    return tx.payment.create({ data: payment });
  }

  /**
   * Payments that the provider was asked about at `limit` or earlier, and never answered. They
   * are not due any more. Returns each of them once.
   */
  stopAsking(limit: Date): Promise<{ id: string; invoiceId: string }[]> {
    return this.prisma.client.payment.updateManyAndReturn({
      where: { status: 'pending', nextTryAt: { not: null }, askedAt: { lte: limit } },
      data: { nextTryAt: null },
      select: { id: true, invoiceId: true },
    });
  }

  /**
   * Takes the payments that are due, and counts the try. Until `claimedUntil` they belong to
   * the caller. If that worker stops, somebody else gets them after that.
   */
  async claimDue(now: Date, claimedUntil: Date, limit: number): Promise<DuePayment[]> {
    const claimed = await this.prisma.client.$queryRaw<{ id: string }[]>`
      UPDATE payments
      SET next_try_at = ${claimedUntil.toISOString()}::timestamptz,
        asked_at = COALESCE(asked_at, ${now.toISOString()}::timestamptz),
        attempts = attempts + 1
      WHERE id IN (
        SELECT id FROM payments
        WHERE status = 'pending' AND next_try_at <= ${now.toISOString()}::timestamptz
        ORDER BY next_try_at
        LIMIT ${limit}::int
        FOR UPDATE SKIP LOCKED
      )
      RETURNING id`;
    if (claimed.length === 0) return [];
    return this.prisma.client.payment.findMany({
      where: { id: { in: claimed.map(({ id }) => id) } },
      include: withInvoice,
    });
  }

  /** Returns false when the payment had its answer already. */
  async complete(id: string, result: PaymentResult, now: Date, tx: Tx): Promise<boolean> {
    const answer: Prisma.PaymentUpdateManyMutationInput = result.approved
      ? { status: 'succeeded', providerId: result.providerId }
      : { status: 'failed', failureReason: result.reason };
    const { count } = await tx.payment.updateMany({
      where: { id, status: 'pending' },
      data: { ...answer, completedAt: now, cardToken: null, lastError: null },
    });
    return count === 1;
  }

  async retryAt(id: string, nextTryAt: Date, lastError: string): Promise<void> {
    await this.prisma.client.payment.updateMany({
      where: { id, status: 'pending' },
      data: { nextTryAt, lastError },
    });
  }
}

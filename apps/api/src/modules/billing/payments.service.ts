import type { OffsetPage } from '@haulboard/contracts';
import type { Invoice, Payment } from '@haulboard/db';
import { Injectable } from '@nestjs/common';
import { AuditService } from '../../platform/audit/audit.service';
import type { AuthContext } from '../../platform/auth/auth-context';
import { ConflictError } from '../../platform/http/errors';
import { OutboxService } from '../../platform/outbox/outbox.service';
import { PrismaService } from '../../platform/prisma/prisma.service';
import type { PageDto } from './dto/page.dto';
import type { PayInvoiceDto } from './dto/pay-invoice.dto';
import { PaymentDto } from './dto/payment.dto';
import { InvoicesRepository } from './invoices.repository';
import { InvoicesService } from './invoices.service';
import type { PaymentResult } from './payment-provider';
import { PaymentsRepository } from './payments.repository';

/**
 * A payment is saved as `pending`, the `payments` job asks the provider, and `finish` saves
 * the answer. While it is pending, its amount is set aside on the invoice, so nobody can pay
 * the same part a second time. Both sides lock the invoice first.
 */
@Injectable()
export class PaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly payments: PaymentsRepository,
    private readonly invoices: InvoicesRepository,
    private readonly invoicesService: InvoicesService,
    private readonly outbox: OutboxService,
    private readonly audit: AuditService,
  ) {}

  async list(
    auth: AuthContext,
    invoiceId: string,
    { page, pageSize }: PageDto,
  ): Promise<OffsetPage<PaymentDto>> {
    await this.invoicesService.get(auth, invoiceId);
    const { rows, total } = await this.payments.findPage(invoiceId, { page, pageSize });
    return { items: rows.map((row) => PaymentDto.fromRow(row)), page, pageSize, total };
  }

  /** Suspended customers can pay as well. That is often how a suspension ends. */
  async pay(auth: AuthContext, invoiceId: string, input: PayInvoiceDto): Promise<PaymentDto> {
    const { amountCents, cardToken, idempotencyKey } = input;
    await this.invoicesService.get(auth, invoiceId);
    const payment = await this.prisma.transaction(async (tx) => {
      const invoice = await this.invoices.lock(invoiceId, tx);
      // Only now: a second click that came at the same moment has just waited for the first.
      const earlier = await this.payments.findByKey(invoiceId, idempotencyKey, tx);
      if (earlier) return sameAmount(earlier, amountCents);
      assertOpen(invoice, amountCents);

      const created = await this.payments.create(
        { invoiceId, amountCents, idempotencyKey, cardToken, nextTryAt: new Date() },
        tx,
      );
      const pendingCents = invoice.pendingCents + amountCents;
      await this.invoices.savePaid(invoiceId, { pendingCents }, tx);
      await this.audit.record(
        auth,
        {
          action: 'payment.created',
          entity: { type: 'payment', id: created.id },
          customerId: invoice.customerId,
          details: { invoice: invoice.number, amountCents },
        },
        tx,
      );
      return created;
    });
    return PaymentDto.fromRow(payment);
  }

  /** Saves the answer of the provider. The second time it does nothing. */
  async finish(
    { id, invoiceId, amountCents }: Pick<Payment, 'id' | 'invoiceId' | 'amountCents'>,
    result: PaymentResult,
  ): Promise<void> {
    const now = new Date();
    await this.prisma.transaction(async (tx) => {
      const invoice = await this.invoices.lock(invoiceId, tx);
      if (!(await this.payments.complete(id, result, now, tx))) return;

      const pendingCents = invoice.pendingCents - amountCents;
      const paidCents = invoice.paidCents + (result.approved ? amountCents : 0);
      if (paidCents < invoice.totalCents) {
        return this.invoices.savePaid(invoiceId, { pendingCents, paidCents }, tx);
      }
      await this.invoices.savePaid(
        invoiceId,
        { pendingCents, paidCents, status: 'paid', paidAt: now },
        tx,
      );
      await this.outbox.publish(tx, {
        type: 'invoice.paid',
        aggregate: { type: 'invoice', id: invoiceId },
        customerId: invoice.customerId,
        payload: { invoiceId, number: invoice.number, paidAt: now.toISOString() },
      });
    });
  }
}

/** We cannot compare the card, because we erase it when the payment is done. */
function sameAmount(earlier: Payment, amountCents: number): Payment {
  if (earlier.amountCents === amountCents) return earlier;
  throw new ConflictError(
    'This idempotency key belongs to a payment of another amount',
    'idempotency_key_reused',
  );
}

function assertOpen(invoice: Invoice, amountCents: number): void {
  const openCents = invoice.totalCents - invoice.paidCents - invoice.pendingCents;
  if (amountCents <= openCents) return;
  if (invoice.status === 'paid') {
    throw new ConflictError('This invoice is already paid', 'invoice_paid');
  }
  const message =
    invoice.pendingCents > 0
      ? 'This is more than what is open. Another payment is still under way'
      : 'This is more than what is open';
  throw new ConflictError(message, 'amount_too_high', { openCents });
}

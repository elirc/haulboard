import type { CustomerView, OffsetPage } from '@haulboard/contracts';
import type { Invoice } from '@haulboard/db';
import { Injectable } from '@nestjs/common';
import { AuditService } from '../../platform/audit/audit.service';
import { systemContext, type AuthContext, type Caller } from '../../platform/auth/auth-context';
import { scopeToTenant } from '../../platform/auth/tenant';
import { ConflictError, NotFoundError } from '../../platform/http/errors';
import { OutboxService } from '../../platform/outbox/outbox.service';
import { PrismaService, type Tx } from '../../platform/prisma/prisma.service';
import { CustomersService } from '../customers/customers.service';
import { DAY_MS, dayOf, formatDay } from './days';
import { InvoiceDto, InvoiceLineDto } from './dto/invoice.dto';
import type { PageDto } from './dto/page.dto';
import type { ListInvoicesDto } from './dto/list-invoices.dto';
import { linesToCsv } from './invoice-csv';
import { InvoicesRepository } from './invoices.repository';

const BILLING = systemContext('billing');

interface Period {
  /** Takes charges from before this moment. */
  end: Date;
  /** Do nothing when the customer already has an invoice that reaches the end. */
  once: boolean;
}

/**
 * After it is issued, only the status of an invoice and what is paid change. To correct one,
 * add an adjustment. `PaymentsService` does the paying.
 */
@Injectable()
export class InvoicesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly invoices: InvoicesRepository,
    private readonly customers: CustomersService,
    private readonly outbox: OutboxService,
    private readonly audit: AuditService,
  ) {}

  async list(auth: AuthContext, filter: ListInvoicesDto): Promise<OffsetPage<InvoiceDto>> {
    const { customerId, status, page, pageSize } = filter;
    const { rows, total } = await this.invoices.findPage(
      scopeToTenant(auth, { customerId, status }),
      { page, pageSize },
    );
    return { items: rows.map((row) => InvoiceDto.fromRow(row)), page, pageSize, total };
  }

  async get(auth: AuthContext, id: string): Promise<InvoiceDto> {
    return InvoiceDto.fromRow(await this.find(auth, id));
  }

  async lines(
    auth: AuthContext,
    id: string,
    { page, pageSize }: PageDto,
  ): Promise<OffsetPage<InvoiceLineDto>> {
    const invoice = await this.find(auth, id);
    const { rows, total } = await this.invoices.findLinePage(invoice.id, { page, pageSize });
    return { items: rows.map((row) => InvoiceLineDto.fromRow(row)), page, pageSize, total };
  }

  async csv(auth: AuthContext, id: string): Promise<{ fileName: string; text: string }> {
    const invoice = await this.find(auth, id);
    const lines = await this.invoices.findAllLines(invoice.id);
    return { fileName: `${invoice.number}.csv`, text: linesToCsv(lines, invoice.currency) };
  }

  /** Everything up to now, for a customer who should not wait for the end of the month. */
  async issueNow(auth: AuthContext, customerId: string): Promise<InvoiceDto> {
    const now = new Date();
    const invoice = await this.issue(auth, customerId, now, { end: now, once: false });
    if (!invoice) {
      throw new ConflictError(
        'There is nothing to invoice, or the credits are larger than the charges',
        'nothing_to_invoice',
      );
    }
    return InvoiceDto.fromRow(invoice);
  }

  /** The invoice for a month. Returns false when the customer has it, or needs none. */
  async issueMonth(customerId: string, monthEnd: Date, now: Date): Promise<boolean> {
    return (await this.issue(BILLING, customerId, now, { end: monthEnd, once: true })) !== null;
  }

  /**
   * An invoice right after a delivery, with everything that is open. Pass the transaction
   * that adds the charges, and call this last: until it ends, nobody else gets a number.
   */
  async issueForDelivery(customer: CustomerView, deliveredAt: Date, tx: Tx): Promise<void> {
    const now = new Date();
    // The clock of a carrier can be ahead of ours. The charges of this delivery come along anyway.
    const end = new Date(Math.max(now.getTime(), deliveredAt.getTime() + 1));
    await this.issueIn(tx, BILLING, customer, now, { end, once: false });
  }

  customersToInvoice(monthEnd: Date): Promise<string[]> {
    return this.invoices.findCustomersToInvoice(monthEnd);
  }

  /** Somebody can still pay on the due date itself. Returns how many it marked. */
  markOverdue(now: Date): Promise<number> {
    return this.invoices.markOverdue(dayOf(now));
  }

  private async issue(
    caller: Caller,
    customerId: string,
    now: Date,
    period: Period,
  ): Promise<Invoice | null> {
    const customer = await this.customers.get(caller, customerId);
    return this.prisma.transaction((tx) => this.issueIn(tx, caller, customer, now, period));
  }

  private async issueIn(
    tx: Tx,
    caller: Caller,
    customer: CustomerView,
    now: Date,
    period: Period,
  ): Promise<Invoice | null> {
    const customerId = customer.id;
    const charges = await this.invoices.lockUninvoiced(customerId, period.end, tx);
    const totalCents = charges.reduce((sum, charge) => sum + charge.amountCents, 0);
    // Credits wait until there is something to take them off.
    if (totalCents <= 0) return null;
    // Only now: if somebody else was making this invoice, we have just waited for them.
    if (period.once && (await this.invoices.hasInvoiceUntil(customerId, period.end, tx))) {
      return null;
    }

    const dueDate = new Date(dayOf(now).getTime() + customer.paymentTermsDays * DAY_MS);
    const invoice = await this.invoices.create(
      {
        number: await this.invoices.nextNumber(now.getUTCFullYear(), tx),
        customerId,
        billingName: customer.name,
        billingEmail: customer.billingEmail,
        currency: customer.currency,
        totalCents,
        periodEnd: period.end,
        issuedAt: now,
        dueDate,
      },
      charges.map((charge) => charge.id),
      tx,
    );
    const { id, number } = invoice;
    await this.audit.record(
      caller,
      {
        action: 'invoice.issued',
        entity: { type: 'invoice', id },
        customerId,
        details: { number, totalCents, charges: charges.length },
      },
      tx,
    );
    await this.outbox.publish(tx, {
      type: 'invoice.issued',
      aggregate: { type: 'invoice', id },
      customerId,
      payload: { invoiceId: id, number, totalCents, dueDate: formatDay(dueDate) },
    });
    return invoice;
  }

  private async find(auth: AuthContext, id: string): Promise<Invoice> {
    const invoice = await this.invoices.findOne(scopeToTenant(auth, { id }));
    if (!invoice) throw new NotFoundError('Invoice');
    return invoice;
  }
}

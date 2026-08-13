import type { OffsetPageQuery } from '@haulboard/contracts';
import type { Invoice, Prisma } from '@haulboard/db';
import { Injectable } from '@nestjs/common';
import { PrismaService, type Tx } from '../../platform/prisma/prisma.service';
import { formatDay } from './days';

type PaidPart = 'status' | 'paidCents' | 'pendingCents' | 'paidAt';
/** `status` is `issued` to begin with, and nothing is paid. */
export type NewInvoice = Omit<Invoice, 'id' | PaidPart>;

const lineFields = {
  id: true,
  type: true,
  description: true,
  amountCents: true,
  incurredAt: true,
  shipment: { select: { id: true, reference: true, customerRef: true } },
} satisfies Prisma.ChargeSelect;
export type InvoiceLine = Prisma.ChargeGetPayload<{ select: typeof lineFields }>;

/** Transport and fuel of one shipment stay together. */
const lineOrder = [
  { incurredAt: 'asc' },
  { shipmentId: 'asc' },
  { type: 'asc' },
  { id: 'asc' },
] satisfies Prisma.ChargeOrderByWithRelationInput[];

/** Reads and writes `invoices`, and gives charges their invoice. */
@Injectable()
export class InvoicesRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** Latest first. */
  async findPage(
    where: Prisma.InvoiceWhereInput,
    { page, pageSize }: OffsetPageQuery,
  ): Promise<{ rows: Invoice[]; total: number }> {
    const [rows, total] = await Promise.all([
      this.prisma.client.invoice.findMany({
        where,
        orderBy: [{ issuedAt: 'desc' }, { number: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.client.invoice.count({ where }),
    ]);
    return { rows, total };
  }

  findOne(where: Prisma.InvoiceWhereInput): Promise<Invoice | null> {
    return this.prisma.client.invoice.findFirst({ where });
  }

  async findLinePage(
    invoiceId: string,
    { page, pageSize }: OffsetPageQuery,
  ): Promise<{ rows: InvoiceLine[]; total: number }> {
    const where = { invoiceId };
    const [rows, total] = await Promise.all([
      this.prisma.client.charge.findMany({
        where,
        select: lineFields,
        orderBy: lineOrder,
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.client.charge.count({ where }),
    ]);
    return { rows, total };
  }

  findAllLines(invoiceId: string): Promise<InvoiceLine[]> {
    const where = { invoiceId };
    return this.prisma.client.charge.findMany({ where, select: lineFields, orderBy: lineOrder });
  }

  /** Customers with an old charge that is not invoiced, and no invoice for the period yet. */
  async findCustomersToInvoice(periodEnd: Date): Promise<string[]> {
    const rows = await this.prisma.client.charge.groupBy({
      by: ['customerId'],
      where: {
        invoiceId: null,
        incurredAt: { lt: periodEnd },
        customer: { invoices: { none: { periodEnd: { gte: periodEnd } } } },
      },
      orderBy: { customerId: 'asc' },
    });
    return rows.map((row) => row.customerId);
  }

  /**
   * What the next invoice of a customer can take, locked until the transaction ends. A
   * second transaction waits here. When the first one is done, PostgreSQL checks the
   * condition again on each row that it waited for, and leaves out what is taken by then.
   *
   * That works because `invoice_id` is on the charge itself. It would not work for a
   * condition on another table, such as "has no invoice line". The order makes sure that two
   * transactions cannot wait for each other.
   */
  lockUninvoiced(
    customerId: string,
    before: Date,
    tx: Tx,
  ): Promise<{ id: string; amountCents: number }[]> {
    return tx.$queryRaw`
      SELECT id, amount_cents AS "amountCents"
      FROM charges
      WHERE customer_id = ${customerId}::uuid
        AND invoice_id IS NULL
        AND incurred_at < ${before.toISOString()}::timestamptz
      ORDER BY id
      FOR NO KEY UPDATE`;
  }

  /** Whether the customer has an invoice that reaches the end of this period or goes past it. */
  async hasInvoiceUntil(customerId: string, periodEnd: Date, tx: Tx): Promise<boolean> {
    const where = { customerId, periodEnd: { gte: periodEnd } };
    return (await tx.invoice.count({ where })) > 0;
  }

  /**
   * Takes the next number of the year. The row stays locked until the transaction ends, so
   * everybody else who needs a number waits: ask for it as late as possible. When the
   * transaction fails, the number goes back.
   */
  async nextNumber(year: number, tx: Tx): Promise<string> {
    const [row] = await tx.$queryRaw<{ lastNumber: number }[]>`
      INSERT INTO invoice_counters (year, last_number)
      VALUES (${year}::int, 1)
      ON CONFLICT (year) DO UPDATE SET last_number = invoice_counters.last_number + 1
      RETURNING last_number AS "lastNumber"`;
    return `INV-${year}-${String(row!.lastNumber).padStart(6, '0')}`;
  }

  /**
   * Get the charges from `lockUninvoiced` in the same transaction. Fails when one of them is
   * on an invoice already: that invoice has a total, and has to keep its lines.
   */
  async create(invoice: NewInvoice, chargeIds: string[], tx: Tx): Promise<Invoice> {
    const row = await tx.invoice.create({ data: invoice });
    const taken = await tx.$executeRaw`
      UPDATE charges SET invoice_id = ${row.id}::uuid
      WHERE id = ANY(${chargeIds}::uuid[]) AND invoice_id IS NULL`;
    if (taken !== chargeIds.length) {
      throw new Error(`Only ${taken} of ${chargeIds.length} charges were free to invoice`);
    }
    return row;
  }

  /** Everybody else who changes this invoice waits until the transaction ends. */
  async lock(id: string, tx: Tx): Promise<Invoice> {
    await tx.$queryRaw`SELECT id FROM invoices WHERE id = ${id}::uuid FOR NO KEY UPDATE`;
    return tx.invoice.findUniqueOrThrow({ where: { id } });
  }

  /** Read the old amounts with `lock` in the same transaction. */
  async savePaid(id: string, paid: Partial<Pick<Invoice, PaidPart>>, tx: Tx): Promise<void> {
    await tx.invoice.update({ where: { id }, data: paid });
  }

  /** Not when payments for all of it are under way: the customer did that in time. */
  markOverdue(today: Date): Promise<number> {
    return this.prisma.client.$executeRaw`
      UPDATE invoices SET status = 'overdue'
      WHERE status = 'issued'
        AND due_date < ${formatDay(today)}::date
        AND paid_cents + pending_cents < total_cents`;
  }
}

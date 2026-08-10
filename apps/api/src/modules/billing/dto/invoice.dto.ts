import type { ChargeType, InvoiceLineView, InvoiceStatus, InvoiceView } from '@haulboard/contracts';
import type { Invoice } from '@haulboard/db';
import { formatDay } from '../days';
import type { InvoiceLine } from '../invoices.repository';

/** What the API returns for an invoice. */
export class InvoiceDto implements InvoiceView {
  id!: string;
  number!: string;
  customerId!: string;
  billedTo!: InvoiceView['billedTo'];
  status!: InvoiceStatus;
  currency!: string;
  totalCents!: number;
  paidCents!: number;
  pendingCents!: number;
  periodEnd!: string;
  issuedAt!: string;
  dueDate!: string;
  paidAt!: string | null;

  static fromRow(row: Invoice): InvoiceDto {
    const dto = new InvoiceDto();
    dto.id = row.id;
    dto.number = row.number;
    dto.customerId = row.customerId;
    dto.billedTo = { name: row.billingName, email: row.billingEmail };
    dto.status = row.status;
    dto.currency = row.currency;
    dto.totalCents = row.totalCents;
    dto.paidCents = row.paidCents;
    dto.pendingCents = row.pendingCents;
    dto.periodEnd = row.periodEnd.toISOString();
    dto.issuedAt = row.issuedAt.toISOString();
    dto.dueDate = formatDay(row.dueDate);
    dto.paidAt = row.paidAt?.toISOString() ?? null;
    return dto;
  }
}

export class InvoiceLineDto implements InvoiceLineView {
  chargeId!: string;
  type!: ChargeType;
  description!: string;
  amountCents!: number;
  incurredAt!: string;
  shipment!: InvoiceLineView['shipment'];

  static fromRow(row: InvoiceLine): InvoiceLineDto {
    const dto = new InvoiceLineDto();
    dto.chargeId = row.id;
    dto.type = row.type;
    dto.description = row.description;
    dto.amountCents = row.amountCents;
    dto.incurredAt = row.incurredAt.toISOString();
    dto.shipment = row.shipment;
    return dto;
  }
}

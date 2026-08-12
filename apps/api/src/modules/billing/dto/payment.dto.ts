import type { PaymentStatus, PaymentView } from '@haulboard/contracts';
import type { Payment } from '@haulboard/db';

/** What the API returns for a payment. */
export class PaymentDto implements PaymentView {
  id!: string;
  invoiceId!: string;
  status!: PaymentStatus;
  amountCents!: number;
  failureReason!: string | null;
  createdAt!: string;
  completedAt!: string | null;

  static fromRow(row: Payment): PaymentDto {
    const dto = new PaymentDto();
    dto.id = row.id;
    dto.invoiceId = row.invoiceId;
    dto.status = row.status;
    dto.amountCents = row.amountCents;
    dto.failureReason = row.failureReason;
    dto.createdAt = row.createdAt.toISOString();
    dto.completedAt = row.completedAt?.toISOString() ?? null;
    return dto;
  }
}

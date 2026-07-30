import type { ChargeType, ChargeView } from '@haulboard/contracts';
import type { Charge } from '@haulboard/db';

/** What the API returns for a charge. */
export class ChargeDto implements ChargeView {
  id!: string;
  customerId!: string;
  shipmentId!: string | null;
  type!: ChargeType;
  description!: string;
  amountCents!: number;
  currency!: string;
  incurredAt!: string;
  invoiceId!: string | null;
  createdAt!: string;

  static fromRow(row: Charge): ChargeDto {
    const dto = new ChargeDto();
    dto.id = row.id;
    dto.customerId = row.customerId;
    dto.shipmentId = row.shipmentId;
    dto.type = row.type;
    dto.description = row.description;
    dto.amountCents = row.amountCents;
    dto.currency = row.currency;
    dto.incurredAt = row.incurredAt.toISOString();
    dto.invoiceId = row.invoiceId;
    dto.createdAt = row.createdAt.toISOString();
    return dto;
  }
}

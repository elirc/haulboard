import { chargeQuerySchema, type ChargeType } from '@haulboard/contracts';
import { ZodPipe } from '../../../platform/http/zod.pipe';

const pipe = new ZodPipe(chargeQuerySchema);

export class ListChargesDto {
  page!: number;
  pageSize!: number;
  customerId?: string;
  shipmentId?: string;
  type?: ChargeType;

  static fromQuery(query: unknown): ListChargesDto {
    const input = pipe.transform(query);
    const dto = new ListChargesDto();
    dto.page = input.page;
    dto.pageSize = input.pageSize;
    dto.customerId = input.customerId;
    dto.shipmentId = input.shipmentId;
    dto.type = input.type;
    return dto;
  }
}

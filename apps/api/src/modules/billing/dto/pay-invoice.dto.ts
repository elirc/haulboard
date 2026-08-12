import { idempotencyKeySchema, payInvoiceSchema } from '@haulboard/contracts';
import { ZodPipe } from '../../../platform/http/zod.pipe';

const pipe = new ZodPipe(payInvoiceSchema.extend({ idempotencyKey: idempotencyKeySchema }));

export class PayInvoiceDto {
  amountCents!: number;
  cardToken!: string;
  idempotencyKey!: string;

  static fromRequest(body: unknown, idempotencyKey: unknown): PayInvoiceDto {
    const input = pipe.transform({ ...(body as object), idempotencyKey });
    const dto = new PayInvoiceDto();
    dto.amountCents = input.amountCents;
    dto.cardToken = input.cardToken;
    dto.idempotencyKey = input.idempotencyKey;
    return dto;
  }
}

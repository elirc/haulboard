import { endRateCardSchema } from '@haulboard/contracts';
import { ZodPipe } from '../../../platform/http/zod.pipe';
import { parseDay } from '../days';

const pipe = new ZodPipe(endRateCardSchema);

export class EndRateCardDto {
  validTo!: Date;

  static fromBody(body: unknown): EndRateCardDto {
    const dto = new EndRateCardDto();
    dto.validTo = parseDay(pipe.transform(body).validTo);
    return dto;
  }
}

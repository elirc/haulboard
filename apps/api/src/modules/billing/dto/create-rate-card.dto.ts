import { createRateCardSchema, type RateCardLineInput } from '@haulboard/contracts';
import { ZodPipe } from '../../../platform/http/zod.pipe';
import { parseDay } from '../days';

const pipe = new ZodPipe(createRateCardSchema);

export class CreateRateCardDto {
  customerId!: string | null;
  name!: string;
  currency!: string;
  validFrom!: Date;
  validTo!: Date | null;
  fuelSurchargeBps!: number;
  lines!: RateCardLineInput[];

  static fromBody(body: unknown): CreateRateCardDto {
    const input = pipe.transform(body);
    const dto = new CreateRateCardDto();
    dto.customerId = input.customerId;
    dto.name = input.name;
    dto.currency = input.currency;
    dto.validFrom = parseDay(input.validFrom);
    dto.validTo = input.validTo === null ? null : parseDay(input.validTo);
    dto.fuelSurchargeBps = input.fuelSurchargeBps;
    dto.lines = input.lines;
    return dto;
  }
}

import {
  createRateCardSchema,
  replaceRateCardLinesSchema,
  type RateCardLineInput,
} from '@haulboard/contracts';
import { ZodPipe } from '../../../platform/http/zod.pipe';
import { parseDay } from '../days';

const createPipe = new ZodPipe(createRateCardSchema);
const linesPipe = new ZodPipe(replaceRateCardLinesSchema);

export class CreateRateCardDto {
  customerId!: string | null;
  name!: string;
  currency!: string;
  validFrom!: Date;
  validTo!: Date | null;
  fuelSurchargeBps!: number;
  lines!: RateCardLineInput[];

  static fromBody(body: unknown): CreateRateCardDto {
    const input = createPipe.transform(body);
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

export class ReplaceLinesDto {
  lines!: RateCardLineInput[];

  static fromBody(body: unknown): ReplaceLinesDto {
    const dto = new ReplaceLinesDto();
    dto.lines = linesPipe.transform(body).lines;
    return dto;
  }
}

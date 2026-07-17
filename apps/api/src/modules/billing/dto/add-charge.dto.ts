import { addChargeSchema, type AddChargeInput } from '@haulboard/contracts';
import { ZodPipe } from '../../../platform/http/zod.pipe';

const pipe = new ZodPipe(addChargeSchema);

export class AddChargeDto {
  type!: AddChargeInput['type'];
  description!: string;
  amountCents!: number;

  static fromBody(body: unknown): AddChargeDto {
    const input = pipe.transform(body);
    const dto = new AddChargeDto();
    dto.type = input.type;
    dto.description = input.description;
    dto.amountCents = input.amountCents;
    return dto;
  }
}

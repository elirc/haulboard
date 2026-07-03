import { rateCardQuerySchema } from '@haulboard/contracts';
import { ZodPipe } from '../../../platform/http/zod.pipe';
import { parseDay } from '../days';

const pipe = new ZodPipe(rateCardQuerySchema);

export class ListRateCardsDto {
  page!: number;
  pageSize!: number;
  /** Undefined lists every card, null only the default ones. */
  customerId?: string | null;
  activeOn?: Date;

  static fromQuery(query: unknown): ListRateCardsDto {
    const input = pipe.transform(query);
    const dto = new ListRateCardsDto();
    dto.page = input.page;
    dto.pageSize = input.pageSize;
    dto.customerId = input.customerId === 'default' ? null : input.customerId;
    dto.activeOn = input.activeOn ? parseDay(input.activeOn) : undefined;
    return dto;
  }
}

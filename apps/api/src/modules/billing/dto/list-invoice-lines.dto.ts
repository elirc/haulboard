import { offsetPageQuerySchema } from '@haulboard/contracts';
import { ZodPipe } from '../../../platform/http/zod.pipe';

const pipe = new ZodPipe(offsetPageQuerySchema);

export class ListInvoiceLinesDto {
  page!: number;
  pageSize!: number;

  static fromQuery(query: unknown): ListInvoiceLinesDto {
    const input = pipe.transform(query);
    const dto = new ListInvoiceLinesDto();
    dto.page = input.page;
    dto.pageSize = input.pageSize;
    return dto;
  }
}

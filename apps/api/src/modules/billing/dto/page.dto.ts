import { offsetPageQuerySchema } from '@haulboard/contracts';
import { ZodPipe } from '../../../platform/http/zod.pipe';

const pipe = new ZodPipe(offsetPageQuerySchema);

export class PageDto {
  page!: number;
  pageSize!: number;

  static fromQuery(query: unknown): PageDto {
    const input = pipe.transform(query);
    const dto = new PageDto();
    dto.page = input.page;
    dto.pageSize = input.pageSize;
    return dto;
  }
}

import { invoiceQuerySchema, type InvoiceStatus } from '@haulboard/contracts';
import { ZodPipe } from '../../../platform/http/zod.pipe';

const pipe = new ZodPipe(invoiceQuerySchema);

export class ListInvoicesDto {
  page!: number;
  pageSize!: number;
  customerId?: string;
  status?: InvoiceStatus;

  static fromQuery(query: unknown): ListInvoicesDto {
    const input = pipe.transform(query);
    const dto = new ListInvoicesDto();
    dto.page = input.page;
    dto.pageSize = input.pageSize;
    dto.customerId = input.customerId;
    dto.status = input.status;
    return dto;
  }
}

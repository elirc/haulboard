import type { OffsetPage } from '@haulboard/contracts';
import { Controller, Get, Param, Post, Query, StreamableFile } from '@nestjs/common';
import type { AuthContext } from '../../platform/auth/auth-context';
import { Auth, Roles } from '../../platform/auth/decorators';
import { IdPipe } from '../../platform/http/id.pipe';
import type { InvoiceDto, InvoiceLineDto } from './dto/invoice.dto';
import { ListInvoiceLinesDto } from './dto/list-invoice-lines.dto';
import { ListInvoicesDto } from './dto/list-invoices.dto';
import { InvoicesService } from './invoices.service';

const invoiceParam = new IdPipe('Invoice');

/** Customers read their own invoices. Billing staff read all of them, and can issue one. */
@Roles('customer', 'billing')
@Controller('api')
export class InvoicesController {
  constructor(private readonly invoices: InvoicesService) {}

  @Get('invoices')
  list(@Auth() auth: AuthContext, @Query() query: unknown): Promise<OffsetPage<InvoiceDto>> {
    return this.invoices.list(auth, ListInvoicesDto.fromQuery(query));
  }

  @Get('invoices/:id')
  get(@Auth() auth: AuthContext, @Param('id', invoiceParam) id: string): Promise<InvoiceDto> {
    return this.invoices.get(auth, id);
  }

  @Get('invoices/:id/lines')
  lines(
    @Auth() auth: AuthContext,
    @Param('id', invoiceParam) id: string,
    @Query() query: unknown,
  ): Promise<OffsetPage<InvoiceLineDto>> {
    return this.invoices.lines(auth, id, ListInvoiceLinesDto.fromQuery(query));
  }

  @Get('invoices/:id/lines.csv')
  async csv(
    @Auth() auth: AuthContext,
    @Param('id', invoiceParam) id: string,
  ): Promise<StreamableFile> {
    const { fileName, text } = await this.invoices.csv(auth, id);
    return new StreamableFile(Buffer.from(text), {
      type: 'text/csv; charset=utf-8',
      disposition: `attachment; filename="${fileName}"`,
    });
  }

  /** Does not wait for the monthly run. */
  @Roles('billing')
  @Post('billing/customers/:id/invoices')
  issue(
    @Auth() auth: AuthContext,
    @Param('id', new IdPipe('Customer')) customerId: string,
  ): Promise<InvoiceDto> {
    return this.invoices.issueNow(auth, customerId);
  }
}

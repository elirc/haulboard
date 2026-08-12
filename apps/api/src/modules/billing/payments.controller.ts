import { IDEMPOTENCY_KEY_HEADER, type OffsetPage } from '@haulboard/contracts';
import { Body, Controller, Get, Headers, Param, Post, Query } from '@nestjs/common';
import type { AuthContext } from '../../platform/auth/auth-context';
import { Auth, Roles } from '../../platform/auth/decorators';
import { IdPipe } from '../../platform/http/id.pipe';
import { PageDto } from './dto/page.dto';
import { PayInvoiceDto } from './dto/pay-invoice.dto';
import type { PaymentDto } from './dto/payment.dto';
import { PaymentsService } from './payments.service';

const invoiceParam = new IdPipe('Invoice');

/** Customers pay their own invoices. Billing staff see the payments of all of them. */
@Roles('customer', 'billing')
@Controller('api/invoices/:id/payments')
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Get()
  list(
    @Auth() auth: AuthContext,
    @Param('id', invoiceParam) invoiceId: string,
    @Query() query: unknown,
  ): Promise<OffsetPage<PaymentDto>> {
    return this.payments.list(auth, invoiceId, PageDto.fromQuery(query));
  }

  /** The same key again returns the payment that it made the first time. */
  @Roles('customer')
  @Post()
  pay(
    @Auth() auth: AuthContext,
    @Param('id', invoiceParam) invoiceId: string,
    @Body() body: unknown,
    @Headers(IDEMPOTENCY_KEY_HEADER.toLowerCase()) idempotencyKey: unknown,
  ): Promise<PaymentDto> {
    return this.payments.pay(auth, invoiceId, PayInvoiceDto.fromRequest(body, idempotencyKey));
  }
}

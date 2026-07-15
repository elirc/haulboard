import {
  bookQuoteSchema,
  createQuoteSchema,
  type BookQuoteInput,
  type CreateQuoteInput,
  type QuoteView,
  type ShipmentDetail,
} from '@haulboard/contracts';
import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import type { AuthContext } from '../../platform/auth/auth-context';
import { Auth, Roles } from '../../platform/auth/decorators';
import { IdPipe } from '../../platform/http/id.pipe';
import { ZodPipe } from '../../platform/http/zod.pipe';
import { QuotesService } from './quotes.service';

const quoteParam = new IdPipe('Quote');

@Roles('customer', 'dispatcher')
@Controller('api/quotes')
export class QuotesController {
  constructor(private readonly quotes: QuotesService) {}

  @Post()
  create(
    @Auth() auth: AuthContext,
    @Body(new ZodPipe(createQuoteSchema)) input: CreateQuoteInput,
  ): Promise<QuoteView> {
    return this.quotes.create(auth, input);
  }

  @Get(':id')
  get(@Auth() auth: AuthContext, @Param('id', quoteParam) id: string): Promise<QuoteView> {
    return this.quotes.get(auth, id);
  }

  @Post(':id/book')
  book(
    @Auth() auth: AuthContext,
    @Param('id', quoteParam) id: string,
    @Body(new ZodPipe(bookQuoteSchema)) input: BookQuoteInput,
  ): Promise<ShipmentDetail> {
    return this.quotes.book(auth, id, input);
  }
}

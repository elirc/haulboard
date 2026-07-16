import {
  arriveReceiptSchema,
  countReceiptSchema,
  createReceiptSchema,
  listReceiptsQuerySchema,
  type ArriveReceiptInput,
  type CountReceiptInput,
  type CreateReceiptInput,
  type ListReceiptsQuery,
  type Page,
  type ReceiptDetail,
  type ReceiptSummary,
} from '@haulboard/contracts';
import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import type { AuthContext } from '../../platform/auth/auth-context';
import { Auth, Roles } from '../../platform/auth/decorators';
import { IdPipe } from '../../platform/http/id.pipe';
import { ZodPipe } from '../../platform/http/zod.pipe';
import { ReceiptsService } from './receipts.service';

@Controller('api/receipts')
export class ReceiptsController {
  constructor(private readonly receipts: ReceiptsService) {}

  @Roles('customer', 'dispatcher', 'warehouse')
  @Post()
  create(
    @Auth() auth: AuthContext,
    @Body(new ZodPipe(createReceiptSchema)) input: CreateReceiptInput,
  ): Promise<ReceiptDetail> {
    return this.receipts.create(auth, input);
  }

  @Roles('customer', 'dispatcher', 'warehouse', 'billing')
  @Get()
  list(
    @Auth() auth: AuthContext,
    @Query(new ZodPipe(listReceiptsQuerySchema)) query: ListReceiptsQuery,
  ): Promise<Page<ReceiptSummary>> {
    return this.receipts.list(auth, query);
  }

  @Roles('customer', 'dispatcher', 'warehouse', 'billing')
  @Get(':id')
  get(
    @Auth() auth: AuthContext,
    @Param('id', new IdPipe('Receipt')) id: string,
  ): Promise<ReceiptDetail> {
    return this.receipts.get(auth, id);
  }

  @Roles('warehouse')
  @Post(':id/arrive')
  @HttpCode(200)
  arrive(
    @Auth() auth: AuthContext,
    @Param('id', new IdPipe('Receipt')) id: string,
    @Body(new ZodPipe(arriveReceiptSchema)) input: ArriveReceiptInput,
  ): Promise<ReceiptDetail> {
    return this.receipts.arrive(auth, id, input);
  }

  @Roles('warehouse')
  @Post(':id/counts')
  @HttpCode(200)
  count(
    @Auth() auth: AuthContext,
    @Param('id', new IdPipe('Receipt')) id: string,
    @Body(new ZodPipe(countReceiptSchema)) input: CountReceiptInput,
  ): Promise<ReceiptDetail> {
    return this.receipts.count(auth, id, input);
  }

  @Roles('warehouse')
  @Post(':id/complete')
  @HttpCode(200)
  complete(
    @Auth() auth: AuthContext,
    @Param('id', new IdPipe('Receipt')) id: string,
  ): Promise<ReceiptDetail> {
    return this.receipts.complete(auth, id);
  }
}

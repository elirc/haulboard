import {
  createOrderSchema,
  listOrdersQuerySchema,
  type CreateOrderInput,
  type ListOrdersQuery,
  type OrderDetail,
  type OrderSummary,
  type Page,
} from '@haulboard/contracts';
import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import type { AuthContext } from '../../platform/auth/auth-context';
import { Auth, Roles } from '../../platform/auth/decorators';
import { IdPipe } from '../../platform/http/id.pipe';
import { ZodPipe } from '../../platform/http/zod.pipe';
import { OrdersService } from './orders.service';

@Controller('api/orders')
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}

  @Roles('customer', 'dispatcher', 'warehouse')
  @Post()
  create(
    @Auth() auth: AuthContext,
    @Body(new ZodPipe(createOrderSchema)) input: CreateOrderInput,
  ): Promise<OrderDetail> {
    return this.orders.create(auth, input);
  }

  @Roles('customer', 'dispatcher', 'warehouse', 'billing')
  @Get()
  list(
    @Auth() auth: AuthContext,
    @Query(new ZodPipe(listOrdersQuerySchema)) query: ListOrdersQuery,
  ): Promise<Page<OrderSummary>> {
    return this.orders.list(auth, query);
  }

  @Roles('customer', 'dispatcher', 'warehouse', 'billing')
  @Get(':id')
  get(
    @Auth() auth: AuthContext,
    @Param('id', new IdPipe('Order')) id: string,
  ): Promise<OrderDetail> {
    return this.orders.get(auth, id);
  }

  @Roles('dispatcher', 'warehouse')
  @Post(':id/allocate')
  @HttpCode(200)
  allocate(
    @Auth() auth: AuthContext,
    @Param('id', new IdPipe('Order')) id: string,
  ): Promise<OrderDetail> {
    return this.orders.allocate(auth, id);
  }
}

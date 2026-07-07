import {
  createSkuSchema,
  listSkusQuerySchema,
  type CreateSkuInput,
  type ListSkusQuery,
  type Page,
  type Sku,
  type SkuStock,
} from '@haulboard/contracts';
import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import type { AuthContext } from '../../platform/auth/auth-context';
import { Auth, Roles } from '../../platform/auth/decorators';
import { IdPipe } from '../../platform/http/id.pipe';
import { ZodPipe } from '../../platform/http/zod.pipe';
import { SkusService } from './skus.service';

@Controller('api/skus')
export class SkusController {
  constructor(private readonly skus: SkusService) {}

  @Roles('customer', 'dispatcher', 'warehouse')
  @Post()
  create(
    @Auth() auth: AuthContext,
    @Body(new ZodPipe(createSkuSchema)) input: CreateSkuInput,
  ): Promise<Sku> {
    return this.skus.create(auth, input);
  }

  @Roles('customer', 'dispatcher', 'warehouse', 'billing')
  @Get()
  list(
    @Auth() auth: AuthContext,
    @Query(new ZodPipe(listSkusQuerySchema)) query: ListSkusQuery,
  ): Promise<Page<Sku>> {
    return this.skus.list(auth, query);
  }

  @Roles('customer', 'dispatcher', 'warehouse', 'billing')
  @Get(':id')
  get(@Auth() auth: AuthContext, @Param('id', new IdPipe('SKU')) id: string): Promise<Sku> {
    return this.skus.get(auth, id);
  }

  @Roles('customer', 'dispatcher', 'warehouse', 'billing')
  @Get(':id/stock')
  stock(@Auth() auth: AuthContext, @Param('id', new IdPipe('SKU')) id: string): Promise<SkuStock> {
    return this.skus.stock(auth, id);
  }
}

import {
  createBinSchema,
  createWarehouseSchema,
  listBinsQuerySchema,
  pageQuerySchema,
  type Bin,
  type CreateBinInput,
  type CreateWarehouseInput,
  type ListBinsQuery,
  type Page,
  type PageQuery,
  type Warehouse,
} from '@haulboard/contracts';
import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { Roles } from '../../platform/auth/decorators';
import { IdPipe } from '../../platform/http/id.pipe';
import { ZodPipe } from '../../platform/http/zod.pipe';
import { WarehousesService } from './warehouses.service';

@Controller('api/warehouses')
export class WarehousesController {
  constructor(private readonly warehouses: WarehousesService) {}

  @Roles('admin')
  @Post()
  create(
    @Body(new ZodPipe(createWarehouseSchema)) input: CreateWarehouseInput,
  ): Promise<Warehouse> {
    return this.warehouses.create(input);
  }

  /** Customers may read this too: they need to know where to send their goods. */
  @Roles('customer', 'dispatcher', 'warehouse', 'billing')
  @Get()
  list(@Query(new ZodPipe(pageQuerySchema)) query: PageQuery): Promise<Page<Warehouse>> {
    return this.warehouses.list(query);
  }

  @Roles('customer', 'dispatcher', 'warehouse', 'billing')
  @Get(':id')
  get(@Param('id', new IdPipe('Warehouse')) id: string): Promise<Warehouse> {
    return this.warehouses.get(id);
  }

  @Roles('warehouse')
  @Post(':id/bins')
  createBin(
    @Param('id', new IdPipe('Warehouse')) id: string,
    @Body(new ZodPipe(createBinSchema)) input: CreateBinInput,
  ): Promise<Bin> {
    return this.warehouses.createBin(id, input);
  }

  @Roles('dispatcher', 'warehouse')
  @Get(':id/bins')
  listBins(
    @Param('id', new IdPipe('Warehouse')) id: string,
    @Query(new ZodPipe(listBinsQuerySchema)) query: ListBinsQuery,
  ): Promise<Page<Bin>> {
    return this.warehouses.listBins(id, query);
  }
}

import {
  createVehicleSchema,
  pageQuerySchema,
  type CreateVehicleInput,
  type Page,
  type PageQuery,
  type VehicleView,
} from '@haulboard/contracts';
import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { Roles } from '../../platform/auth/decorators';
import { ZodPipe } from '../../platform/http/zod.pipe';
import { toVehicle } from './fleet-views';
import { VehiclesService } from './vehicles.service';

@Roles('dispatcher')
@Controller('api/vehicles')
export class VehiclesController {
  constructor(private readonly vehicles: VehiclesService) {}

  @Post()
  async create(
    @Body(new ZodPipe(createVehicleSchema)) input: CreateVehicleInput,
  ): Promise<VehicleView> {
    return toVehicle(await this.vehicles.create(input));
  }

  @Get()
  async list(@Query(new ZodPipe(pageQuerySchema)) query: PageQuery): Promise<Page<VehicleView>> {
    const { items, nextCursor } = await this.vehicles.list(query);
    return { items: items.map(toVehicle), nextCursor };
  }
}

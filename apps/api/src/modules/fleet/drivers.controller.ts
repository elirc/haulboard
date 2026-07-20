import {
  createDriverSchema,
  pageQuerySchema,
  type CreateDriverInput,
  type DriverView,
  type Page,
  type PageQuery,
} from '@haulboard/contracts';
import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { Roles } from '../../platform/auth/decorators';
import { ZodPipe } from '../../platform/http/zod.pipe';
import { DriversService } from './drivers.service';
import { toDriver } from './fleet-views';

@Controller('api/drivers')
export class DriversController {
  constructor(private readonly drivers: DriversService) {}

  /** For admins, because nobody else can look up a user. */
  @Roles('admin')
  @Post()
  async create(
    @Body(new ZodPipe(createDriverSchema)) input: CreateDriverInput,
  ): Promise<DriverView> {
    return toDriver(await this.drivers.create(input));
  }

  @Roles('dispatcher')
  @Get()
  async list(@Query(new ZodPipe(pageQuerySchema)) query: PageQuery): Promise<Page<DriverView>> {
    const { items, nextCursor } = await this.drivers.list(query);
    return { items: items.map(toDriver), nextCursor };
  }
}

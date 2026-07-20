import {
  assignRouteSchema,
  createRouteSchema,
  listRoutesQuerySchema,
  setRouteStopsSchema,
  startRouteSchema,
  type AssignRouteInput,
  type CreateRouteInput,
  type ListRoutesQuery,
  type Page,
  type RouteDetail,
  type RouteSummary,
  type SetRouteStopsInput,
  type StartRouteInput,
} from '@haulboard/contracts';
import { Body, Controller, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import type { AuthContext } from '../../platform/auth/auth-context';
import { Auth, Roles } from '../../platform/auth/decorators';
import { IdPipe } from '../../platform/http/id.pipe';
import { ZodPipe } from '../../platform/http/zod.pipe';
import { toRouteDetail, toRouteSummary } from './fleet-views';
import { RoutesService } from './routes.service';

const routeParam = new IdPipe('Route');

@Roles('dispatcher')
@Controller('api/routes')
export class RoutesController {
  constructor(private readonly routes: RoutesService) {}

  @Post()
  async create(
    @Auth() auth: AuthContext,
    @Body(new ZodPipe(createRouteSchema)) input: CreateRouteInput,
  ): Promise<RouteDetail> {
    return toRouteDetail(await this.routes.create(auth, input));
  }

  @Get()
  async list(
    @Query(new ZodPipe(listRoutesQuerySchema)) query: ListRoutesQuery,
  ): Promise<Page<RouteSummary>> {
    const { items, nextCursor } = await this.routes.list(query);
    return { items: items.map(toRouteSummary), nextCursor };
  }

  @Get(':id')
  async get(@Param('id', routeParam) id: string): Promise<RouteDetail> {
    return toRouteDetail(await this.routes.get(id));
  }

  @Put(':id/stops')
  async setStops(
    @Param('id', routeParam) id: string,
    @Body(new ZodPipe(setRouteStopsSchema)) input: SetRouteStopsInput,
  ): Promise<RouteDetail> {
    return toRouteDetail(await this.routes.setStops(id, input));
  }

  @Put(':id/assignment')
  async assign(
    @Param('id', routeParam) id: string,
    @Body(new ZodPipe(assignRouteSchema)) input: AssignRouteInput,
  ): Promise<RouteDetail> {
    return toRouteDetail(await this.routes.assign(id, input));
  }

  @Post(':id/start')
  @HttpCode(200)
  async start(
    @Param('id', routeParam) id: string,
    @Body(new ZodPipe(startRouteSchema)) input: StartRouteInput,
  ): Promise<RouteDetail> {
    return toRouteDetail(await this.routes.start(id, input));
  }
}

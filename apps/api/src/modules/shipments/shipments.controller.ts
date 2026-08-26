import {
  cancelShipmentSchema,
  createShipmentSchema,
  listShipmentsQuerySchema,
  replaceLegsSchema,
  reportProblemSchema,
  type CancelShipmentInput,
  type CreateShipmentInput,
  type ListShipmentsQuery,
  type Page,
  type QuoteView,
  type ReplaceLegsInput,
  type ReportProblemInput,
  type ShipmentDetail,
  type ShipmentSummary,
} from '@haulboard/contracts';
import { Body, Controller, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import type { AuthContext } from '../../platform/auth/auth-context';
import { Auth, Roles } from '../../platform/auth/decorators';
import { IdPipe } from '../../platform/http/id.pipe';
import { ZodPipe } from '../../platform/http/zod.pipe';
import { LegsService } from './legs.service';
import { QuotesService } from './quotes.service';
import { ShipmentsService } from './shipments.service';

@Controller('api/shipments')
export class ShipmentsController {
  constructor(
    private readonly shipments: ShipmentsService,
    private readonly legs: LegsService,
    private readonly quotes: QuotesService,
  ) {}

  @Roles('customer', 'dispatcher')
  @Post()
  create(
    @Auth() auth: AuthContext,
    @Body(new ZodPipe(createShipmentSchema)) input: CreateShipmentInput,
  ): Promise<ShipmentDetail> {
    return this.shipments.create(auth, input);
  }

  @Roles('customer', 'dispatcher', 'warehouse', 'billing')
  @Get()
  list(
    @Auth() auth: AuthContext,
    @Query(new ZodPipe(listShipmentsQuerySchema)) query: ListShipmentsQuery,
  ): Promise<Page<ShipmentSummary>> {
    return this.shipments.list(auth, query);
  }

  @Roles('customer', 'dispatcher', 'warehouse', 'billing')
  @Get(':id')
  get(
    @Auth() auth: AuthContext,
    @Param('id', new IdPipe('Shipment')) id: string,
  ): Promise<ShipmentDetail> {
    return this.shipments.get(auth, id);
  }

  @Roles('customer', 'dispatcher')
  @Post(':id/cancel')
  @HttpCode(200)
  cancel(
    @Auth() auth: AuthContext,
    @Param('id', new IdPipe('Shipment')) id: string,
    @Body(new ZodPipe(cancelShipmentSchema)) { reason }: CancelShipmentInput,
  ): Promise<ShipmentDetail> {
    return this.shipments.cancel(auth, id, reason);
  }

  /** For a shipment that is not booked yet. Book it with `POST /api/quotes/:id/book`. */
  @Roles('customer', 'dispatcher')
  @Post(':id/quotes')
  quote(
    @Auth() auth: AuthContext,
    @Param('id', new IdPipe('Shipment')) id: string,
  ): Promise<QuoteView> {
    return this.quotes.createFor(auth, id);
  }

  /** For a problem that nobody reported, and to reopen a shipment that was delivered. */
  @Roles('dispatcher')
  @Post(':id/exceptions')
  reportProblem(
    @Auth() auth: AuthContext,
    @Param('id', new IdPipe('Shipment')) id: string,
    @Body(new ZodPipe(reportProblemSchema)) { reason }: ReportProblemInput,
  ): Promise<ShipmentDetail> {
    return this.shipments.reportProblem(auth, id, reason);
  }

  @Roles('dispatcher')
  @Put(':id/legs')
  replaceLegs(
    @Auth() auth: AuthContext,
    @Param('id', new IdPipe('Shipment')) id: string,
    @Body(new ZodPipe(replaceLegsSchema)) input: ReplaceLegsInput,
  ): Promise<ShipmentDetail> {
    return this.legs.replace(auth, id, input);
  }
}

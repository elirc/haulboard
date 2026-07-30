import {
  cancelShipmentSchema,
  createShipmentSchema,
  listShipmentsQuerySchema,
  replaceLegsSchema,
  type CancelShipmentInput,
  type CreateShipmentInput,
  type ListShipmentsQuery,
  type Page,
  type ReplaceLegsInput,
  type ShipmentDetail,
  type ShipmentSummary,
} from '@haulboard/contracts';
import { Body, Controller, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import type { AuthContext } from '../../platform/auth/auth-context';
import { Auth, Roles } from '../../platform/auth/decorators';
import { IdPipe } from '../../platform/http/id.pipe';
import { ZodPipe } from '../../platform/http/zod.pipe';
import { LegsService } from './legs.service';
import { ShipmentsService } from './shipments.service';

@Controller('api/shipments')
export class ShipmentsController {
  constructor(
    private readonly shipments: ShipmentsService,
    private readonly legs: LegsService,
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

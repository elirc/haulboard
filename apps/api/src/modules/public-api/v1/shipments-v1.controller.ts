import {
  listShipmentsV1Schema,
  type ListShipmentsV1Query,
  type Page,
  type ShipmentDetailV1,
  type ShipmentV1,
} from '@haulboard/contracts';
import { Controller, Get, Param, Query } from '@nestjs/common';
import type { AuthContext } from '../../../platform/auth/auth-context';
import { Auth } from '../../../platform/auth/decorators';
import { IdPipe } from '../../../platform/http/id.pipe';
import { ZodPipe } from '../../../platform/http/zod.pipe';
import { ShipmentsService } from '../../shipments/shipments.service';
import { ApiKeyAuth } from '../api-key.guard';
import { toShipmentDetailV1, toShipmentV1 } from './shipment-v1';

@Controller('public/v1/shipments')
export class ShipmentsV1Controller {
  constructor(private readonly shipments: ShipmentsService) {}

  @ApiKeyAuth('read')
  @Get()
  async list(
    @Auth() auth: AuthContext,
    @Query(new ZodPipe(listShipmentsV1Schema)) query: ListShipmentsV1Query,
  ): Promise<Page<ShipmentV1>> {
    const { items, nextCursor } = await this.shipments.list(auth, query);
    return { items: items.map(toShipmentV1), nextCursor };
  }

  @ApiKeyAuth('read')
  @Get(':id')
  async get(
    @Auth() auth: AuthContext,
    @Param('id', new IdPipe('Shipment')) id: string,
  ): Promise<ShipmentDetailV1> {
    return toShipmentDetailV1(await this.shipments.get(auth, id));
  }
}

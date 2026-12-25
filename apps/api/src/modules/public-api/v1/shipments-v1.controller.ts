import {
  cancelShipmentV1Schema,
  createShipmentV1Schema,
  listShipmentsV1Schema,
  type CancelShipmentV1,
  type CreateShipmentV1,
  type ListShipmentsV1Query,
  type Page,
  type ShipmentDetailV1,
  type ShipmentV1,
} from '@haulboard/contracts';
import { Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import type { AuthContext } from '../../../platform/auth/auth-context';
import { Auth } from '../../../platform/auth/decorators';
import { customerForWrite } from '../../../platform/auth/tenant';
import { ConflictError } from '../../../platform/http/errors';
import { IdPipe } from '../../../platform/http/id.pipe';
import { ZodPipe } from '../../../platform/http/zod.pipe';
import { ShipmentsService } from '../../shipments/shipments.service';
import { ApiKeyAuth } from '../api-key.guard';
import { IdempotencyKey, IdempotencyService } from '../idempotency.service';
import { JsonBody } from '../json-body';
import { fromCreateV1, toShipmentDetailV1, toShipmentV1 } from './shipment-v1';

@Controller('public/v1/shipments')
export class ShipmentsV1Controller {
  constructor(
    private readonly shipments: ShipmentsService,
    private readonly idempotency: IdempotencyService,
  ) {}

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

  @ApiKeyAuth('write')
  @Post()
  create(
    @Auth() auth: AuthContext,
    @IdempotencyKey() key: string,
    @JsonBody(new ZodPipe(createShipmentV1Schema)) input: CreateShipmentV1,
  ): Promise<ShipmentDetailV1> {
    const request = { operation: 'create shipment', input };
    return this.idempotency.once(customerForWrite(auth), key, request, async (tx) => {
      const { id } = await this.shipments.createIn(tx, auth, fromCreateV1(input));
      return toShipmentDetailV1(await this.shipments.get(auth, id, tx));
    });
  }

  /** Needs no key, because a shipment that is cancelled already gives the same answer. */
  @ApiKeyAuth('write')
  @Post(':id/cancel')
  @HttpCode(200)
  async cancel(
    @Auth() auth: AuthContext,
    @Param('id', new IdPipe('Shipment')) id: string,
    @JsonBody(new ZodPipe(cancelShipmentV1Schema)) { reason }: CancelShipmentV1,
  ): Promise<ShipmentDetailV1> {
    try {
      return toShipmentDetailV1(await this.shipments.cancel(auth, id, reason ?? undefined));
    } catch (error) {
      if (!isCancelledAlready(error)) throw error;
      return toShipmentDetailV1(await this.shipments.get(auth, id));
    }
  }
}

function isCancelledAlready(error: unknown): boolean {
  if (!(error instanceof ConflictError) || error.code !== 'invalid_transition') return false;
  return (error.details as { from?: string } | undefined)?.from === 'cancelled';
}

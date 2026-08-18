import { packOrderSchema, type OrderDetail, type PackOrderInput } from '@haulboard/contracts';
import { Body, Controller, HttpCode, Param, Post } from '@nestjs/common';
import type { AuthContext } from '../../platform/auth/auth-context';
import { Auth, Roles } from '../../platform/auth/decorators';
import { IdPipe } from '../../platform/http/id.pipe';
import { ZodPipe } from '../../platform/http/zod.pipe';
import { DispatchService } from './dispatch.service';
import { PackingService } from './packing.service';

@Controller('api/orders/:id')
export class PackingController {
  constructor(
    private readonly packing: PackingService,
    private readonly dispatching: DispatchService,
  ) {}

  @Roles('warehouse')
  @Post('pack')
  @HttpCode(200)
  pack(
    @Auth() auth: AuthContext,
    @Param('id', new IdPipe('Order')) id: string,
    @Body(new ZodPipe(packOrderSchema)) input: PackOrderInput,
  ): Promise<OrderDetail> {
    return this.packing.pack(auth, id, input);
  }

  @Roles('dispatcher', 'warehouse')
  @Post('shipment')
  @HttpCode(200)
  replaceShipment(
    @Auth() auth: AuthContext,
    @Param('id', new IdPipe('Order')) id: string,
  ): Promise<OrderDetail> {
    return this.packing.replaceShipment(auth, id);
  }

  @Roles('warehouse')
  @Post('dispatch')
  @HttpCode(200)
  dispatch(
    @Auth() auth: AuthContext,
    @Param('id', new IdPipe('Order')) id: string,
  ): Promise<OrderDetail> {
    return this.dispatching.dispatch(auth, id);
  }
}

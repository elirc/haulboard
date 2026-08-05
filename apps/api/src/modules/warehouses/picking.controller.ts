import {
  confirmPickSchema,
  type ConfirmPickInput,
  type NextPick,
  type PickTask,
} from '@haulboard/contracts';
import { Body, Controller, HttpCode, Param, Post } from '@nestjs/common';
import type { AuthContext } from '../../platform/auth/auth-context';
import { Auth, Roles } from '../../platform/auth/decorators';
import { IdPipe } from '../../platform/http/id.pipe';
import { ZodPipe } from '../../platform/http/zod.pipe';
import { PickingService } from './picking.service';

@Roles('warehouse')
@Controller('api')
export class PickingController {
  constructor(private readonly picking: PickingService) {}

  @Post('warehouses/:id/picks/next')
  @HttpCode(200)
  async next(
    @Auth() auth: AuthContext,
    @Param('id', new IdPipe('Warehouse')) id: string,
  ): Promise<NextPick> {
    return { task: await this.picking.claimNext(auth, id) };
  }

  @Post('picks/:id/confirm')
  @HttpCode(200)
  confirm(
    @Auth() auth: AuthContext,
    @Param('id', new IdPipe('Pick task')) id: string,
    @Body(new ZodPipe(confirmPickSchema)) input: ConfirmPickInput,
  ): Promise<PickTask> {
    return this.picking.confirm(auth, id, input);
  }

  @Post('picks/:id/put-back')
  @HttpCode(204)
  putBack(
    @Auth() auth: AuthContext,
    @Param('id', new IdPipe('Pick task')) id: string,
  ): Promise<void> {
    return this.picking.putBack(auth, id);
  }
}

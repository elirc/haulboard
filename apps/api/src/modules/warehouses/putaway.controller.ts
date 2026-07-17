import {
  listPutawayQuerySchema,
  putAwaySchema,
  type ListPutawayQuery,
  type PutAwayInput,
  type PutawayList,
} from '@haulboard/contracts';
import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import type { AuthContext } from '../../platform/auth/auth-context';
import { Auth, Roles } from '../../platform/auth/decorators';
import { IdPipe } from '../../platform/http/id.pipe';
import { ZodPipe } from '../../platform/http/zod.pipe';
import { PutawayService } from './putaway.service';

@Roles('warehouse')
@Controller('api/warehouses/:id/putaway')
export class PutawayController {
  constructor(private readonly putaway: PutawayService) {}

  @Get()
  list(
    @Auth() auth: AuthContext,
    @Param('id', new IdPipe('Warehouse')) id: string,
    @Query(new ZodPipe(listPutawayQuerySchema)) query: ListPutawayQuery,
  ): Promise<PutawayList> {
    return this.putaway.list(auth, id, query);
  }

  @Post()
  @HttpCode(204)
  putAway(
    @Auth() auth: AuthContext,
    @Param('id', new IdPipe('Warehouse')) id: string,
    @Body(new ZodPipe(putAwaySchema)) input: PutAwayInput,
  ): Promise<void> {
    return this.putaway.putAway(auth, id, input);
  }
}

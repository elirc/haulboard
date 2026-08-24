import {
  listMovementsQuerySchema,
  type ListMovementsQuery,
  type StockMovementList,
} from '@haulboard/contracts';
import { Controller, Get, Param, Query } from '@nestjs/common';
import type { AuthContext } from '../../platform/auth/auth-context';
import { Auth, Roles } from '../../platform/auth/decorators';
import { IdPipe } from '../../platform/http/id.pipe';
import { ZodPipe } from '../../platform/http/zod.pipe';
import { MovementsService } from './movements.service';

@Roles('dispatcher', 'warehouse')
@Controller('api/warehouses/:id/movements')
export class MovementsController {
  constructor(private readonly movements: MovementsService) {}

  @Get()
  list(
    @Auth() auth: AuthContext,
    @Param('id', new IdPipe('Warehouse')) id: string,
    @Query(new ZodPipe(listMovementsQuerySchema)) query: ListMovementsQuery,
  ): Promise<StockMovementList> {
    return this.movements.list(auth, id, query);
  }
}

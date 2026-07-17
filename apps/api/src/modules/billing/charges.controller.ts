import type { OffsetPage } from '@haulboard/contracts';
import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import type { AuthContext } from '../../platform/auth/auth-context';
import { Auth, Roles } from '../../platform/auth/decorators';
import { IdPipe } from '../../platform/http/id.pipe';
import { ChargesService } from './charges.service';
import { AddChargeDto } from './dto/add-charge.dto';
import type { ChargeDto } from './dto/charge.dto';
import { ListChargesDto } from './dto/list-charges.dto';

/** Billing staff only. Customers see their charges on the invoice. */
@Roles('billing')
@Controller('api/billing')
export class ChargesController {
  constructor(private readonly charges: ChargesService) {}

  @Get('charges')
  list(@Auth() auth: AuthContext, @Query() query: unknown): Promise<OffsetPage<ChargeDto>> {
    return this.charges.list(auth, ListChargesDto.fromQuery(query));
  }

  /** Something extra, such as a liftgate, or a correction. */
  @Post('shipments/:id/charges')
  add(
    @Auth() auth: AuthContext,
    @Param('id', new IdPipe('Shipment')) shipmentId: string,
    @Body() body: unknown,
  ): Promise<ChargeDto> {
    return this.charges.add(auth, shipmentId, AddChargeDto.fromBody(body));
  }
}

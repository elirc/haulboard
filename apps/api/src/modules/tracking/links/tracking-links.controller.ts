import type { TrackingLink, TrackingLinkState } from '@haulboard/contracts';
import { Controller, Delete, Get, HttpCode, Param, Post } from '@nestjs/common';
import type { AuthContext } from '../../../platform/auth/auth-context';
import { Auth, Roles } from '../../../platform/auth/decorators';
import { IdPipe } from '../../../platform/http/id.pipe';
import { TrackingLinksService } from './tracking-links.service';

@Roles('customer', 'dispatcher')
@Controller('api/shipments/:id/tracking-link')
export class TrackingLinksController {
  constructor(private readonly links: TrackingLinksService) {}

  @Get()
  async find(
    @Auth() auth: AuthContext,
    @Param('id', new IdPipe('Shipment')) id: string,
  ): Promise<TrackingLinkState> {
    return { link: await this.links.find(auth, id) };
  }

  @Post()
  @HttpCode(200)
  create(
    @Auth() auth: AuthContext,
    @Param('id', new IdPipe('Shipment')) id: string,
  ): Promise<TrackingLink> {
    return this.links.create(auth, id);
  }

  @Delete()
  @HttpCode(204)
  turnOff(
    @Auth() auth: AuthContext,
    @Param('id', new IdPipe('Shipment')) id: string,
  ): Promise<void> {
    return this.links.turnOff(auth, id);
  }
}

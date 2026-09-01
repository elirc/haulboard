import type { TimelineEntry } from '@haulboard/contracts';
import { Controller, Get, Param } from '@nestjs/common';
import { Roles } from '../../../platform/auth/decorators';
import { IdPipe } from '../../../platform/http/id.pipe';
import { TimelineService } from './timeline.service';

@Roles('customer', 'dispatcher', 'warehouse', 'billing')
@Controller('api/shipments/:id/timeline')
export class TimelineController {
  constructor(private readonly timeline: TimelineService) {}

  @Get()
  get(@Param('id', new IdPipe('Shipment')) id: string): Promise<TimelineEntry[]> {
    return this.timeline.get(id);
  }
}

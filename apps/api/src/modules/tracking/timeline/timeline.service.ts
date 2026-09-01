import type { TimelineEntry } from '@haulboard/contracts';
import { Injectable } from '@nestjs/common';
import { NotFoundError } from '../../../platform/http/errors';
import { PrismaService } from '../../../platform/prisma/prisma.service';
import { ShipmentsService } from '../../shipments/shipments.service';
import { mergeTimeline } from './timeline';

/** What happened to a shipment, from our own records and from the scans of its carriers. */
@Injectable()
export class TimelineService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly shipments: ShipmentsService,
  ) {}

  async get(shipmentId: string): Promise<TimelineEntry[]> {
    const [history, scans] = await Promise.all([
      this.shipments.history(shipmentId),
      this.prisma.client.trackingEvent.findMany({ where: { shipmentId }, orderBy: { id: 'asc' } }),
    ]);
    // Every shipment has a history, from the moment that it is created.
    if (history.length === 0) throw new NotFoundError('Shipment');
    return mergeTimeline(history, scans);
  }
}

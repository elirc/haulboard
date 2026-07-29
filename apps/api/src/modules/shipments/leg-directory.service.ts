import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../platform/prisma/prisma.service';

/** Where a carrier's parcel belongs. */
export interface LegOfParcel {
  legId: string;
  shipmentId: string;
  customerId: string;
}

/** Finds legs for modules that hear from carriers. They know a tracking number and no more. */
@Injectable()
export class LegDirectoryService {
  constructor(private readonly prisma: PrismaService) {}

  /** Across all accounts, so do not show the result to a user without a check. */
  async findByTrackingNumber(
    carrierId: string,
    trackingNumber: string,
  ): Promise<LegOfParcel | null> {
    const leg = await this.prisma.client.shipmentLeg.findUnique({
      where: { carrierId_trackingNumber: { carrierId, trackingNumber } },
      select: { id: true, shipmentId: true, shipment: { select: { customerId: true } } },
    });
    if (!leg) return null;
    return { legId: leg.id, shipmentId: leg.shipmentId, customerId: leg.shipment.customerId };
  }
}

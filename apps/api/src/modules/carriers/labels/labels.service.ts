import { Injectable } from '@nestjs/common';
import type { AuthContext } from '../../../platform/auth/auth-context';
import { NotFoundError } from '../../../platform/http/errors';
import { PrismaService } from '../../../platform/prisma/prisma.service';
import { ShipmentsService } from '../../shipments/shipments.service';

export interface LabelDocument {
  fileName: string;
  contentType: string;
  content: Uint8Array;
}

@Injectable()
export class LabelsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly shipments: ShipmentsService,
  ) {}

  /** Only a label that is ready. One of a cancelled or replaced leg must not be printed. */
  async document(auth: AuthContext, shipmentId: string, legId: string): Promise<LabelDocument> {
    // This decides whether the caller may see the shipment.
    const { reference, legs } = await this.shipments.get(auth, shipmentId);
    const leg = legs.find(({ id, status }) => id === legId && status !== 'cancelled');
    if (!leg) throw new NotFoundError('Label');
    const label = await this.prisma.client.carrierLabel.findFirst({
      where: { legId, status: 'ready' },
      select: { content: true, contentType: true },
    });
    if (!label?.content || !label.contentType) throw new NotFoundError('Label');
    const { content, contentType } = label;
    return { fileName: `${reference}-${leg.sequence}.pdf`, contentType, content };
  }
}

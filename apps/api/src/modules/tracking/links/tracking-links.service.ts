import {
  isFinalStatus,
  type ShipmentDetail,
  type TrackedShipment,
  type TrackingLink,
} from '@haulboard/contracts';
import type { TrackingLink as TrackingLinkRow } from '@haulboard/db';
import { Inject, Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { APP_CONFIG, type AppConfig } from '../../../config/config';
import { AuditService } from '../../../platform/audit/audit.service';
import { systemContext, type AuthContext } from '../../../platform/auth/auth-context';
import { DAY_MS } from '../../../platform/housekeeping/housekeeping';
import { ConflictError, NotFoundError } from '../../../platform/http/errors';
import { PrismaService } from '../../../platform/prisma/prisma.service';
import { ShipmentsService } from '../../shipments/shipments.service';
import { toTrackedShipment } from './tracked-shipment';

/** 16 bytes in base64url. Too many to guess, and still short enough for a text message. */
const TOKEN_FORMAT = /^[\w-]{22}$/;

/** Counted from the delivery or the cancellation. Until then, people need their link. */
const OPEN_AFTER_END_MS = 90 * DAY_MS;

/**
 * Links that show one shipment to people without a login. A shipment has one at most. The
 * calls of a signed-in person go through `ShipmentsService.get`, which refuses the shipment
 * of another account.
 */
@Injectable()
export class TrackingLinksService {
  private readonly system = systemContext('tracking');

  constructor(
    private readonly prisma: PrismaService,
    private readonly shipments: ShipmentsService,
    private readonly audit: AuditService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async find(auth: AuthContext, shipmentId: string): Promise<TrackingLink | null> {
    if (hasEnded(await this.shipments.get(auth, shipmentId))) return null;
    const row = await this.prisma.client.trackingLink.findUnique({ where: { shipmentId } });
    return row && this.toLink(row);
  }

  /** The link of the shipment. Asking again gives the same one, because others may have it. */
  async create(auth: AuthContext, shipmentId: string): Promise<TrackingLink> {
    const shipment = await this.shipments.get(auth, shipmentId);
    if (hasEnded(shipment)) {
      throw new ConflictError('This shipment ended too long ago to be followed');
    }
    const { reference, customer } = shipment;
    const token = randomBytes(16).toString('base64url');
    const row = await this.prisma.transaction(async (tx) => {
      const { count } = await tx.trackingLink.createMany({
        data: [{ shipmentId, token }],
        skipDuplicates: true,
      });
      if (count === 1) {
        await this.audit.record(
          auth,
          {
            action: 'tracking_link.created',
            entity: { type: 'shipment', id: shipmentId },
            customerId: customer.id,
            details: { reference },
          },
          tx,
        );
      }
      return tx.trackingLink.findUnique({ where: { shipmentId } });
    });
    if (!row) throw new ConflictError('Somebody has just turned this link off. Try again');
    return this.toLink(row);
  }

  /** For a link that got into the wrong hands. The next one has another address. */
  async turnOff(auth: AuthContext, shipmentId: string): Promise<void> {
    const { reference, customer } = await this.shipments.get(auth, shipmentId);
    await this.prisma.transaction(async (tx) => {
      const { count } = await tx.trackingLink.deleteMany({ where: { shipmentId } });
      if (count === 0) return;
      await this.audit.record(
        auth,
        {
          action: 'tracking_link.turned_off',
          entity: { type: 'shipment', id: shipmentId },
          customerId: customer.id,
          details: { reference },
        },
        tx,
      );
    });
  }

  /** The same error for every token that opens nothing, so that nobody learns why. */
  async open(token: string): Promise<TrackedShipment> {
    const row = TOKEN_FORMAT.test(token)
      ? await this.prisma.client.trackingLink.findUnique({ where: { token } })
      : null;
    const shipment = row && (await this.shipments.get(this.system, row.shipmentId));
    if (!shipment || hasEnded(shipment)) throw new NotFoundError('Tracking link');
    return toTrackedShipment(shipment);
  }

  private toLink({ token, createdAt }: TrackingLinkRow): TrackingLink {
    return { url: `${this.config.WEB_ORIGIN}/track/${token}`, createdAt: createdAt.toISOString() };
  }
}

/** A link that opens nothing any more. */
function hasEnded({ status, statusOccurredAt }: ShipmentDetail): boolean {
  return isFinalStatus(status) && Date.parse(statusOccurredAt) < Date.now() - OPEN_AFTER_END_MS;
}

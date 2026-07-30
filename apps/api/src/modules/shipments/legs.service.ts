import type {
  Address,
  ParcelInput,
  ReplaceLegsInput,
  ShipmentDetail,
  ShipmentStatus,
} from '@haulboard/contracts';
import { Injectable } from '@nestjs/common';
import type { AuthContext } from '../../platform/auth/auth-context';
import { scopeToTenant } from '../../platform/auth/tenant';
import { InvalidInputError, NotFoundError } from '../../platform/http/errors';
import { PrismaService, type Tx } from '../../platform/prisma/prisma.service';
import { CarriersService } from '../carriers/carriers.service';
import { ShipmentStatusService } from './shipment-status.service';
import { addressOf } from './shipment-views';
import { ShipmentsService } from './shipments.service';

/** What a carrier needs to know to move one leg. */
export interface LegToShip {
  id: string;
  shipmentId: string;
  customerId: string;
  /** For the carrier, such as "SHP-00012345-1". No other leg ever has the same one. */
  reference: string;
  status: ShipmentStatus;
  carrierId: string;
  carrierService: string | null;
  trackingNumber: string | null;
  origin: Address;
  destination: Address;
  parcels: ParcelInput[];
}

@Injectable()
export class LegsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly carriers: CarriersService,
    private readonly shipments: ShipmentsService,
    private readonly status: ShipmentStatusService,
  ) {}

  /**
   * Lets other carriers move a booked shipment, or several of them one after the other.
   * The price that was agreed with the customer stays as it is.
   */
  async replace(
    auth: AuthContext,
    id: string,
    { legs }: ReplaceLegsInput,
  ): Promise<ShipmentDetail> {
    await this.carriers.requireActive(legs.map(({ carrierId }) => carrierId));
    this.checkServices(legs);

    await this.prisma.transaction(async (tx) => {
      const shipment = await tx.shipment.findFirst({
        where: scopeToTenant(auth, { id }),
        select: { origin: true, destination: true },
      });
      if (!shipment) throw new NotFoundError('Shipment');
      const handOvers = legs.flatMap(({ handOver }) => handOver ?? []);
      const stops = [addressOf(shipment.origin), ...handOvers, addressOf(shipment.destination)];
      const plan = legs.map(({ carrierId, carrierService }, index) => ({
        carrierId,
        carrierService: carrierService ?? null,
        origin: stops[index]!,
        destination: stops[index + 1]!,
      }));
      await this.status.replaceLegs(tx, auth, id, plan);
    });
    return this.shipments.get(auth, id);
  }

  /** Every leg the shipment ever had, replaced ones included, across all accounts. */
  async allOf(shipmentId: string): Promise<{ id: string; carrierId: string }[]> {
    return this.prisma.client.shipmentLeg.findMany({
      where: { shipmentId },
      orderBy: { sequence: 'asc' },
      select: { id: true, carrierId: true },
    });
  }

  /** As it is now, across all accounts. */
  async toShip(legId: string): Promise<LegToShip> {
    const leg = await this.prisma.client.shipmentLeg.findUnique({
      where: { id: legId },
      include: {
        shipment: {
          select: { reference: true, customerId: true, parcels: { orderBy: { id: 'asc' } } },
        },
      },
    });
    if (!leg) throw new NotFoundError('Shipment leg');
    const { shipment } = leg;
    return {
      id: leg.id,
      shipmentId: leg.shipmentId,
      customerId: shipment.customerId,
      reference: `${shipment.reference}-${leg.sequence}`,
      status: leg.status,
      carrierId: leg.carrierId,
      carrierService: leg.carrierService,
      trackingNumber: leg.trackingNumber,
      origin: addressOf(leg.origin),
      destination: addressOf(leg.destination),
      parcels: shipment.parcels.map(({ weightGrams, lengthMm, widthMm, heightMm }) => ({
        weightGrams,
        lengthMm,
        widthMm,
        heightMm,
      })),
    };
  }

  /** Tracking events find their leg by this number, so save it as soon as it is known. */
  async setTrackingNumber(tx: Tx, legId: string, trackingNumber: string): Promise<void> {
    await tx.shipmentLeg.update({ where: { id: legId }, data: { trackingNumber } });
  }

  /** Whether the service exists is for the carrier to say, when it makes the label. */
  private checkServices(legs: ReplaceLegsInput['legs']): void {
    const problems = legs.flatMap(({ carrierId, carrierService }, index) => {
      const isOutside = this.carriers.adapterFor(carrierId) !== null;
      if (isOutside === (carrierService !== undefined)) return [];
      const message = isOutside
        ? 'Choose a service of this carrier'
        : 'Our own fleet has no services to choose from';
      return [{ path: `legs.${index}.carrierService`, message }];
    });
    if (problems.length > 0) throw new InvalidInputError('Some fields are not valid', problems);
  }
}

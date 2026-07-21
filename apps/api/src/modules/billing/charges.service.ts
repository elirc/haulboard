import {
  CANCELLATION_FEE_CENTS,
  type DomainEventPayloads,
  type OffsetPage,
  type ShipmentDetail,
} from '@haulboard/contracts';
import { Injectable } from '@nestjs/common';
import { AuditService } from '../../platform/audit/audit.service';
import { systemContext, type AuthContext } from '../../platform/auth/auth-context';
import { scopeToTenant } from '../../platform/auth/tenant';
import { DomainError } from '../../platform/http/errors';
import { PrismaService, type Tx } from '../../platform/prisma/prisma.service';
import { ShipmentsService } from '../shipments/shipments.service';
import { splitAgreedPrice } from './agreed-price';
import { ChargesRepository, type NewCharge } from './charges.repository';
import type { AddChargeDto } from './dto/add-charge.dto';
import { ChargeDto } from './dto/charge.dto';
import type { ListChargesDto } from './dto/list-charges.dto';
import { PricingService } from './pricing.service';

const BILLING = systemContext('billing');

/** A charge never changes. To correct one, add an adjustment. */
@Injectable()
export class ChargesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly charges: ChargesRepository,
    private readonly shipments: ShipmentsService,
    private readonly pricing: PricingService,
    private readonly audit: AuditService,
  ) {}

  async list(auth: AuthContext, filter: ListChargesDto): Promise<OffsetPage<ChargeDto>> {
    const { customerId, shipmentId, type, page, pageSize } = filter;
    const { rows, total } = await this.charges.findPage(
      scopeToTenant(auth, { customerId, shipmentId, type }),
      { page, pageSize },
    );
    return { items: rows.map((row) => ChargeDto.fromRow(row)), page, pageSize, total };
  }

  /** An accessorial charge or an adjustment, decided by a person. */
  async add(auth: AuthContext, shipmentId: string, dto: AddChargeDto): Promise<ChargeDto> {
    const shipment = await this.shipments.get(auth, shipmentId);
    return this.prisma.transaction(async (tx) => {
      const { type, description, amountCents } = dto;
      const { currency } = shipment;
      const charge = await this.charges.add(
        {
          customerId: shipment.customer.id,
          shipmentId,
          type,
          description,
          amountCents,
          currency,
          incurredAt: new Date(),
        },
        tx,
      );
      await this.audit.record(
        auth,
        {
          action: 'charge.added',
          entity: { type: 'charge', id: charge.id },
          customerId: charge.customerId,
          details: { shipmentId, type, description, amountCents, currency },
        },
        tx,
      );
      return ChargeDto.fromRow(charge);
    });
  }

  /**
   * Transport and fuel for a delivered shipment. Nothing if a dispatcher has reopened it
   * since: the next delivery has an event of its own.
   */
  async forDelivery(shipmentId: string): Promise<NewCharge[]> {
    const shipment = await this.shipments.get(BILLING, shipmentId);
    if (!shipment.deliveredAt) return [];

    const { baseCents, fuelCents } = await this.deliveryPrice(shipment);
    const common = {
      customerId: shipment.customer.id,
      shipmentId,
      currency: shipment.currency,
      incurredAt: new Date(shipment.deliveredAt),
    };
    const service = shipment.serviceLevel.replaceAll('_', ' ');
    const charges: NewCharge[] = [
      { ...common, type: 'base', description: `Transport, ${service}`, amountCents: baseCents },
    ];
    if (fuelCents > 0) {
      charges.push({
        ...common,
        type: 'fuel',
        description: 'Fuel surcharge',
        amountCents: fuelCents,
      });
    }
    return charges;
  }

  /**
   * A fee, if the customer cancelled and we had already bought a label. Our own people also
   * cancel when something went wrong on our side. If they did it for the customer, billing
   * staff add the fee as an accessorial charge.
   */
  async forCancellation(
    shipmentId: string,
    cancelledBy: DomainEventPayloads['shipment.cancelled']['cancelledBy'],
  ): Promise<NewCharge[]> {
    // A customer can only cancel before the pickup, so no transport has been charged yet.
    if (cancelledBy !== 'customer') return [];
    const shipment = await this.shipments.get(BILLING, shipmentId);
    // A leg keeps its tracking number when it is cancelled. Our own fleet has none.
    if (!shipment.legs.some((leg) => leg.trackingNumber !== null)) return [];

    return [
      {
        customerId: shipment.customer.id,
        shipmentId,
        type: 'cancellation',
        description: 'Cancelled after the label was bought',
        amountCents: CANCELLATION_FEE_CENTS,
        currency: shipment.currency,
        incurredAt: new Date(shipment.statusOccurredAt),
      },
    ];
  }

  /**
   * Adds what `forDelivery` or `forCancellation` returned. The first charge decides: if
   * the shipment has that one, nothing is added. So a second delivery cannot add a fuel
   * charge next to an older base charge that had none.
   */
  async addOnce(charges: NewCharge[], tx: Tx): Promise<void> {
    for (const charge of charges) {
      if (!(await this.charges.addOnce(charge, tx))) return;
    }
  }

  /** An agreed price stays as it is. The rate card then only says how much of it is fuel. */
  private async deliveryPrice(
    shipment: ShipmentDetail,
  ): Promise<{ baseCents: number; fuelCents: number }> {
    const { priceCents: agreedCents, currency, serviceLevel, origin, destination } = shipment;
    try {
      const price = await this.pricing.price({
        customerId: shipment.customer.id,
        currency,
        serviceLevel,
        origin,
        destination,
        parcels: shipment.parcels,
        // The card of the booking, so that a price change on the way does not matter.
        shipDate: new Date(shipment.bookedAt ?? shipment.createdAt),
      });
      return agreedCents === null ? price : splitAgreedPrice(agreedCents, price);
    } catch (error) {
      // Without any price, the event has to fail and be seen. With an agreed one, a
      // missing rate card must not stop us from charging it.
      if (agreedCents === null || !(error instanceof DomainError)) throw error;
      return { baseCents: agreedCents, fuelCents: 0 };
    }
  }
}

import type { ShipmentDetail } from '@haulboard/contracts';
import { Injectable } from '@nestjs/common';
import { systemContext } from '../../platform/auth/auth-context';
import { DomainError } from '../../platform/http/errors';
import type { Tx } from '../../platform/prisma/prisma.service';
import { ShipmentsService } from '../shipments/shipments.service';
import { splitAgreedPrice } from './agreed-price';
import { ChargesRepository, type NewCharge } from './charges.repository';
import { PricingService } from './pricing.service';

const BILLING = systemContext('billing');

/** The same for everybody, in the currency of the shipment. */
const CANCELLATION_FEE_CENTS = 1500;

/** A charge never changes. To correct one, add an adjustment. */
@Injectable()
export class ChargesService {
  constructor(
    private readonly charges: ChargesRepository,
    private readonly shipments: ShipmentsService,
    private readonly pricing: PricingService,
  ) {}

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

  /** A fee, if we had already bought a label. */
  async forCancellation(shipmentId: string): Promise<NewCharge[]> {
    const shipment = await this.shipments.get(BILLING, shipmentId);
    // A leg keeps its tracking number when it is cancelled. Our own fleet has none.
    if (!shipment.legs.some((leg) => leg.trackingNumber !== null)) return [];
    // Delivered, reopened and then cancelled: the transport is already charged. If the
    // customer gets that back, billing staff add an adjustment.
    if (await this.charges.hasBaseCharge(shipmentId)) return [];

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

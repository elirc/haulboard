import {
  QUOTE_VALID_DAYS,
  SERVICE_LEVELS,
  type BookQuoteInput,
  type CreateQuoteInput,
  type MissingCarrierView,
  type PriceBreakdown,
  type QuoteView,
  type ServiceLevel,
  type ShipmentDetail,
} from '@haulboard/contracts';
import type { Customer, Prisma } from '@haulboard/db';
import { Injectable } from '@nestjs/common';
import { seesAllAccounts, type AuthContext } from '../../platform/auth/auth-context';
import { customerForWrite, scopeToTenant } from '../../platform/auth/tenant';
import { ConflictError, InvalidInputError, NotFoundError } from '../../platform/http/errors';
import { PrismaService, type Tx } from '../../platform/prisma/prisma.service';
import { NoRateError } from '../billing/errors';
import { PricingService } from '../billing/pricing.service';
import { CarriersService } from '../carriers/carriers.service';
import { CustomersService } from '../customers/customers.service';
import { parcelsOf, quoteFields, toQuote } from './quote-views';
import { ShipmentStatusService } from './shipment-status.service';
import { addressOf } from './shipment-views';
import { notOpen, ShipmentsService, type AgreedTerms } from './shipments.service';

const HOUR_MS = 60 * 60 * 1000;

type Route = Pick<CreateQuoteInput, 'origin' | 'destination' | 'parcels'>;

@Injectable()
export class QuotesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly customers: CustomersService,
    private readonly carriers: CarriersService,
    private readonly pricing: PricingService,
    private readonly shipments: ShipmentsService,
    private readonly status: ShipmentStatusService,
  ) {}

  /**
   * Compares what the carriers offer. One that gives no answer is named in `missing`.
   * We ask for our own prices first: without one there is nothing to sell, and no
   * reason to keep the carriers busy. Nothing is saved until everybody has answered,
   * so no transaction waits for a carrier.
   */
  async create(auth: AuthContext, input: CreateQuoteInput): Promise<QuoteView> {
    const customer = await this.customers.requireActive(customerForWrite(auth, input.customerId));
    return this.compare(auth, customer, input);
  }

  /** The same for a shipment that exists and is not booked yet, such as one from an order. */
  async createFor(auth: AuthContext, shipmentId: string): Promise<QuoteView> {
    const shipment = await this.shipments.get(auth, shipmentId);
    if (shipment.status !== 'created') throw notOpen();
    const customer = await this.customers.requireActive(shipment.customer.id);
    const { origin, destination } = shipment;
    const parcels = shipment.parcels.map(({ id: _id, description, ...size }) => ({
      ...size,
      description: description ?? undefined,
    }));
    return this.compare(auth, customer, { origin, destination, parcels }, shipmentId);
  }

  private async compare(
    auth: AuthContext,
    customer: Customer,
    route: Route,
    forShipmentId?: string,
  ): Promise<QuoteView> {
    const { origin, destination, parcels } = route;
    const prices = await this.pricesFor(customer, route);
    const { offers, missing } = await this.carriers.getRates({
      from: origin,
      to: destination,
      parcels,
    });

    const options = offers.flatMap((offer) => {
      const price = prices.get(offer.serviceLevel);
      if (!price) return [];
      return {
        carrierId: offer.carrierId,
        carrierService: offer.service,
        serviceLevel: offer.serviceLevel,
        costCents: offer.amountCents,
        costCurrency: offer.currency,
        priceCents: price.totalCents,
        fuelCents: price.fuelCents,
        rateCardId: price.rateCardId,
        currency: price.currency,
        transitHours: offer.transitHours,
      };
    });
    const missingCarriers = missing.map(
      ({ carrierId, carrierName, reason }): MissingCarrierView => ({
        carrier: { id: carrierId, name: carrierName },
        reason,
      }),
    );
    const { id } = await this.prisma.client.quote.create({
      data: {
        customerId: customer.id,
        origin,
        destination,
        parcels,
        missingCarriers: missingCarriers as unknown as Prisma.InputJsonValue,
        expiresAt: new Date(Date.now() + QUOTE_VALID_DAYS * 24 * HOUR_MS),
        createdById: auth.kind === 'user' ? auth.actorId : null,
        forShipmentId,
        options: { create: options },
      },
      select: { id: true },
    });
    return this.get(auth, id);
  }

  async get(auth: AuthContext, id: string): Promise<QuoteView> {
    const row = await this.prisma.client.quote.findFirst({
      where: scopeToTenant(auth, { id }),
      include: quoteFields,
    });
    if (!row) throw new NotFoundError('Quote');
    const customers = await this.customers.refs([row.customerId]);
    return toQuote(row, customers.get(row.customerId)!, { showCost: seesAllAccounts(auth) });
  }

  /**
   * Turns one option into a booked shipment with one leg, or changes nothing. The price
   * is the one in the quote, also when the rate card has changed since. A quote for a
   * shipment that exists books that one, otherwise there is a new one.
   */
  async book(auth: AuthContext, id: string, input: BookQuoteInput): Promise<ShipmentDetail> {
    const shipmentId = await this.prisma.transaction(async (tx) => {
      const quote = await this.lock(tx, auth, id);
      if (quote.shipment) {
        throw new ConflictError('This quote is already booked', 'quote_booked', {
          shipmentId: quote.shipment.id,
        });
      }
      const now = new Date();
      if (quote.expiresAt <= now) {
        throw new ConflictError('This quote has expired. Ask for a new one', 'quote_expired');
      }
      const option = quote.options.find((candidate) => candidate.id === input.optionId);
      if (!option) {
        throw new InvalidInputError('This option does not belong to the quote', [
          { path: 'optionId', message: 'Unknown option' },
        ]);
      }

      // A quote is good for a week, and we can stop working with a carrier in that time.
      await this.carriers.requireActive([option.carrierId], tx);

      const origin = addressOf(quote.origin);
      const destination = addressOf(quote.destination);
      const { customerId, forShipmentId } = quote;
      const { serviceLevel } = option;
      const { customerRef } = input;
      const terms: AgreedTerms = {
        quoteId: quote.id,
        priceCents: option.priceCents,
        fuelCents: option.fuelCents,
        currency: option.currency,
        promisedAt: new Date(now.getTime() + option.transitHours * HOUR_MS),
      };
      // Both ways refuse a customer who was suspended after the quote.
      let bookedId: string;
      if (forShipmentId) {
        await this.customers.requireActive(customerId, tx);
        await this.shipments.agreeIn(tx, forShipmentId, { ...terms, serviceLevel, customerRef });
        bookedId = forShipmentId;
      } else {
        const parcels = parcelsOf(quote.parcels);
        const request = { customerId, serviceLevel, origin, destination, parcels, customerRef };
        ({ id: bookedId } = await this.shipments.createIn(tx, auth, request, terms));
      }
      await tx.shipmentLeg.create({
        data: {
          shipmentId: bookedId,
          sequence: 1,
          carrierId: option.carrierId,
          carrierService: option.carrierService,
          origin,
          destination,
        },
      });
      await this.status.transition(tx, auth, { shipmentId: bookedId, to: 'booked' });
      return bookedId;
    });
    return this.shipments.get(auth, shipmentId);
  }

  /** What we charge for each service level. A level without a price is not for sale. */
  private async pricesFor(
    customer: Customer,
    { origin, destination, parcels }: Route,
  ): Promise<Map<ServiceLevel, PriceBreakdown>> {
    const prices = new Map<ServiceLevel, PriceBreakdown>();
    let noRate: NoRateError | undefined;
    for (const serviceLevel of SERVICE_LEVELS) {
      try {
        const price = await this.pricing.price({
          customerId: customer.id,
          currency: customer.currency,
          serviceLevel,
          origin,
          destination,
          parcels,
        });
        prices.set(serviceLevel, price);
      } catch (error) {
        if (!(error instanceof NoRateError)) throw error;
        noRate ??= error;
      }
    }
    if (prices.size === 0 && noRate) throw noRate;
    return prices;
  }

  /** Two clicks on "Book" run one after the other, and the second one finds the shipment. */
  private async lock(tx: Tx, auth: AuthContext, id: string) {
    await tx.$queryRaw`SELECT 1 FROM quotes WHERE id = ${id}::uuid FOR NO KEY UPDATE`;
    const quote = await tx.quote.findFirst({
      where: scopeToTenant(auth, { id }),
      include: quoteFields,
    });
    if (!quote) throw new NotFoundError('Quote');
    return quote;
  }
}

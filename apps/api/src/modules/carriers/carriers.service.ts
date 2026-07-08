import { Inject, Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../platform/prisma/prisma.service';
import type { CarrierAdapter, CarrierRate, RateRequest } from './carrier-adapter';
import { CarrierError, type CarrierErrorKind } from './carrier-errors';

/** Injection token for the adapters, one for each outside carrier. */
export const CARRIER_ADAPTERS = Symbol('CARRIER_ADAPTERS');

export interface CarrierName {
  carrierId: string;
  carrierName: string;
}

export type CarrierOffer = CarrierName & CarrierRate;

/** Why a carrier is missing from the offers. */
export type MissingCarrier = CarrierName & { reason: CarrierErrorKind };

export interface CarrierRates {
  offers: CarrierOffer[];
  missing: MissingCarrier[];
}

@Injectable()
export class CarriersService {
  private readonly logger = new Logger(CarriersService.name);
  private readonly adapters: ReadonlyMap<string, CarrierAdapter>;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(CARRIER_ADAPTERS) adapters: CarrierAdapter[],
  ) {
    this.adapters = new Map(adapters.map((adapter) => [adapter.carrierId, adapter]));
  }

  /** Null for our own fleet: we drive those legs, so there is nothing to buy or to ask. */
  adapterFor(carrierId: string): CarrierAdapter | null {
    return this.adapters.get(carrierId) ?? null;
  }

  /**
   * Asks every active carrier at the same time. One that fails is named in `missing` and
   * does not spoil the others. A carrier in neither list does not serve the route.
   */
  async getRates(request: RateRequest): Promise<CarrierRates> {
    const carriers = await this.prisma.client.carrier.findMany({
      where: { active: true, id: { in: [...this.adapters.keys()] } },
      orderBy: { id: 'asc' },
      select: { id: true, name: true },
    });
    const answers = await Promise.all(
      carriers.map(({ id, name }) => this.askOne({ carrierId: id, carrierName: name }, request)),
    );
    return {
      offers: answers.flatMap(({ offers }) => offers),
      missing: answers.flatMap(({ missing }) => missing),
    };
  }

  private async askOne(carrier: CarrierName, request: RateRequest): Promise<CarrierRates> {
    try {
      const rates = await this.adapterFor(carrier.carrierId)?.getRates(request);
      return { offers: (rates ?? []).map((rate) => ({ ...carrier, ...rate })), missing: [] };
    } catch (error) {
      return { offers: [], missing: [{ ...carrier, reason: this.reasonFor(error) }] };
    }
  }

  private reasonFor(error: unknown): CarrierErrorKind {
    if (error instanceof CarrierError) {
      this.logger.warn(error.message);
      return error.kind;
    }
    // A mistake of ours in one adapter. The other carriers can still make an offer.
    this.logger.error(error instanceof Error ? (error.stack ?? error.message) : String(error));
    return 'unavailable';
  }
}

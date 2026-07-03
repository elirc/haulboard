import type { Address, ParcelInput, PriceBreakdown } from '@haulboard/contracts';
import type { ServiceLevel } from '@haulboard/db';
import { Injectable } from '@nestjs/common';
import { InvalidInputError } from '../../platform/http/errors';
import { dayOf, formatDay } from './days';
import { NoRateError } from './errors';
import { Tariff, type TariffPiece, type TariffPrice } from './legacy/tariff';
import { RateCardsRepository, type RateCardWithLines } from './rate-cards.repository';

const GRAMS_PER_POUND = 453.59237;
const MM_PER_INCH = 25.4;
const ZIP = /^\d{5}(-\d{4})?$/;

type Place = Pick<Address, 'postalCode' | 'country'>;
type Parcel = Pick<ParcelInput, 'weightGrams' | 'lengthMm' | 'widthMm' | 'heightMm'>;

export interface PriceRequest {
  customerId: string;
  /** The customer's currency. "USD" when left out. Nothing is converted. */
  currency?: string;
  serviceLevel: ServiceLevel;
  origin: Place;
  destination: Place;
  parcels: Parcel[];
  /** Decides which rate card applies, by its day in UTC. Now when left out. */
  shipDate?: Date;
}

@Injectable()
export class PricingService {
  constructor(private readonly cards: RateCardsRepository) {}

  /**
   * What the customer pays, for all parcels together.
   *
   * - The customer's own rate card replaces the default card as a whole. A service
   *   that is missing from it is not looked up in the default card.
   * - The price depends on the service level, never on the carrier. Ask once per
   *   service level and use the answer for every carrier option.
   * - Each parcel is priced by its zone and billable weight: actual or dimensional,
   *   whichever is higher, in whole pounds. The fuel surcharge is on the sum.
   * - The caller stores the result. A later call can give another price.
   *
   * It reads only, so call it before opening a transaction.
   *
   * @throws NoRateError (422 `no_rate`) when no card or no line covers the request
   * @throws InvalidInputError (422 `invalid_input`) for a bad ZIP code or no parcels
   */
  async price(request: PriceRequest): Promise<PriceBreakdown> {
    const { customerId, currency = 'USD', serviceLevel, parcels } = request;
    if (parcels.length === 0) throw new InvalidInputError('Add at least one parcel');
    const from = zipCode(request.origin, 'origin');
    const to = zipCode(request.destination, 'destination');
    const day = dayOf(request.shipDate ?? new Date());

    const card = await this.cards.findForPricing({ customerId, currency, serviceLevel, day });
    if (!card) throw new NoRateError(`There is no ${currency} rate card for ${formatDay(day)}`);

    const result = await runTariff(card, serviceLevel, day, from, to, parcels);
    return {
      rateCardId: card.id,
      currency: card.currency,
      zone: result.zone,
      baseCents: toCents(result.base),
      fuelCents: toCents(result.fuel),
      totalCents: toCents(result.total),
      parcels: result.pieces.map((piece) => ({
        billableWeightLb: piece.lbs,
        priceCents: toCents(piece.amount),
      })),
    };
  }
}

/** The tariff code works in pounds, inches, dollars and callbacks. None of that leaves here. */
function runTariff(
  card: RateCardWithLines,
  serviceLevel: ServiceLevel,
  day: Date,
  from: string,
  to: string,
  parcels: Parcel[],
): Promise<TariffPrice> {
  const tariff = new Tariff({
    date: toTariffDate(day),
    fuelPercent: card.fuelSurchargeBps / 100,
  });
  return new Promise((resolve, reject) => {
    tariff.price(
      from,
      to,
      parcels.map(toPiece),
      (zone, lbs, next) => {
        const line = card.lines.find((l) => l.zone === zone && l.maxWeightLb >= lbs);
        if (line) next(null, line.priceCents / 100);
        else next(new NoRateError(`No price for ${serviceLevel}, zone ${zone}, ${lbs} lb`));
      },
      (error, result) => {
        if (result) resolve(result);
        else reject(error instanceof Error ? error : new Error(`Tariff: ${error}`));
      },
    );
  });
}

function zipCode(place: Place, field: 'origin' | 'destination'): string {
  if (place.country !== 'US') throw new NoRateError('We only have prices within the US');
  if (!ZIP.test(place.postalCode)) {
    const path = `${field}.postalCode`;
    throw new InvalidInputError('This is not a US ZIP code', [{ path, message: 'Not a ZIP code' }]);
  }
  return place.postalCode;
}

function toPiece(parcel: Parcel): TariffPiece {
  return {
    lbs: parcel.weightGrams / GRAMS_PER_POUND,
    l: parcel.lengthMm / MM_PER_INCH,
    w: parcel.widthMm / MM_PER_INCH,
    h: parcel.heightMm / MM_PER_INCH,
  };
}

/** MM/DD/YYYY */
function toTariffDate(day: Date): string {
  const [year, month, date] = formatDay(day).split('-');
  return `${month}/${date}/${year}`;
}

function toCents(dollars: number): number {
  return Math.round(dollars * 100);
}

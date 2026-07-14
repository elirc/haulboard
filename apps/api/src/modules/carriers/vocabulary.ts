import type { ServiceLevel, ShipmentStatus } from '@haulboard/contracts';
import { Logger } from '@nestjs/common';
import type { CarrierRate } from './carrier-adapter';

/** What the codes and service names of one carrier mean to us. */
export interface Vocabulary {
  /** What we sell each service as. */
  services: Record<string, ServiceLevel>;
  /** A status, or null when the event changes nothing, and a sentence for the customer. */
  events: Record<string, [status: ShipmentStatus | null, description: string]>;
}

const logger = new Logger('CarrierVocabulary');

/** Adds our service level. Leaves out services without one, because we could not price them. */
export function withServiceLevel(
  carrierId: string,
  { services }: Vocabulary,
  rates: Omit<CarrierRate, 'serviceLevel'>[],
): CarrierRate[] {
  return rates.flatMap((rate) => {
    const serviceLevel = Object.hasOwn(services, rate.service) ? services[rate.service] : undefined;
    if (serviceLevel) return [{ ...rate, serviceLevel }];
    logger.warn(`${carrierId} offers ${rate.service}, which we do not know`);
    return [];
  });
}

/** A code that we do not know is kept, without a meaning. */
export function meaningOf(
  { events }: Vocabulary,
  code: string,
): { status: ShipmentStatus | null; description: string | null } {
  const meaning = Object.hasOwn(events, code) ? events[code] : undefined;
  return { status: meaning?.[0] ?? null, description: meaning?.[1] ?? null };
}

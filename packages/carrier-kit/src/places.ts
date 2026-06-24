export interface Place {
  city: string;
  region: string;
}

const JOLIET: Place = { city: 'Joliet', region: 'IL' };

/** The depot for each first digit of a US postal code. */
const DEPOTS: Record<string, Place> = {
  0: { city: 'Newark', region: 'NJ' },
  1: { city: 'Albany', region: 'NY' },
  2: { city: 'Richmond', region: 'VA' },
  3: { city: 'Atlanta', region: 'GA' },
  4: { city: 'Columbus', region: 'OH' },
  5: { city: 'Des Moines', region: 'IA' },
  6: JOLIET,
  7: { city: 'Dallas', region: 'TX' },
  8: { city: 'Denver', region: 'CO' },
  9: { city: 'Reno', region: 'NV' },
};

export function depotFor(postalCode: string): Place {
  return DEPOTS[postalCode.charAt(0)] ?? JOLIET;
}

/** 0 for the same region, up to 9. Prices and transit days grow with it. */
export function zonesBetween(from: string, to: string): number {
  const distance = Math.abs(Number(from.charAt(0)) - Number(to.charAt(0)));
  return Number.isNaN(distance) ? 5 : distance;
}

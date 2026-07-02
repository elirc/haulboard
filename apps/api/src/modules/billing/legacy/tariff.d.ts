/** Pounds and inches. */
export interface TariffPiece {
  lbs: number;
  l: number;
  w: number;
  h: number;
}

/** Money in dollars, rounded to the cent. */
export interface TariffPrice {
  zone: number;
  pieces: { lbs: number; amount: number }[];
  base: number;
  fuel: number;
  total: number;
}

export type TariffError = string | Error;
export type TariffCallback<T> = (error: TariffError | null, result?: T) => void;

export type RateLookup = (zone: number, lbs: number, next: TariffCallback<number>) => void;

export class Tariff {
  constructor(options: {
    /** MM/DD/YYYY */
    date: string;
    fuelPercent?: number;
  });

  zone(from: string, to: string, callback: TariffCallback<number>): void;
  weight(piece: TariffPiece): number;
  price(
    from: string,
    to: string,
    pieces: TariffPiece[],
    rates: RateLookup,
    callback: TariffCallback<TariffPrice>,
  ): void;
}

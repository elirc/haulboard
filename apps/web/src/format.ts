import type { ServiceLevel } from '@haulboard/contracts';

/** How the whole app writes numbers and dates. */
const LOCALE = 'en-US';

const dateTime = new Intl.DateTimeFormat(LOCALE, { dateStyle: 'medium', timeStyle: 'short' });
const date = new Intl.DateTimeFormat(LOCALE, { dateStyle: 'medium' });
const day = new Intl.DateTimeFormat(LOCALE, { dateStyle: 'medium', timeZone: 'UTC' });
const weight = new Intl.NumberFormat(LOCALE, {
  style: 'unit',
  unit: 'kilogram',
  maximumFractionDigits: 1,
});

/** `Jul 2, 2026, 2:10 PM`, in the time zone of the device. */
export const formatDateTime = (iso: string) => dateTime.format(new Date(iso));
/** `Jul 2, 2026`, in the time zone of the device. */
export const formatDate = (iso: string) => date.format(new Date(iso));
/** `Jul 2, 2026` for a calendar day (`2026-07-02`), the same in every time zone. */
export const formatDay = (isoDay: string) => day.format(new Date(isoDay));

export const formatWeight = (grams: number) => weight.format(grams / 1000);

/** `60 × 40 × 30.5 cm`: length, width, height. */
export function formatDimensions(...millimetres: [number, number, number]): string {
  return `${millimetres.map((mm) => mm / 10).join(' × ')} cm`;
}

export function formatMoney(cents: number, currency: string): string {
  return new Intl.NumberFormat(LOCALE, { style: 'currency', currency }).format(cents / 100);
}

const count = new Intl.NumberFormat(LOCALE);
const change = new Intl.NumberFormat(LOCALE, { signDisplay: 'exceptZero' });

/** `1,200` units. */
export const formatCount = (units: number) => count.format(units);
/** `+24` or `-3`, for what came and went. */
export const formatChange = (units: number) => change.format(units);

const SERVICE_LEVELS: Record<ServiceLevel, string> = {
  economy: 'Economy',
  standard: 'Standard',
  express: 'Express',
  same_day: 'Same day',
};
export const formatServiceLevel = (level: ServiceLevel) => SERVICE_LEVELS[level];

/** Midnight at the start of a day from a date field (`2026-07-02`), as the API wants it. */
export function startOfDay(day: string, addDays = 0): string | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!match) return undefined;
  const [, year, month, dayOfMonth] = match.map(Number) as [number, number, number, number];
  // The clock change moves midnight, so let the calendar add the days.
  return new Date(year, month - 1, dayOfMonth + addDays).toISOString();
}

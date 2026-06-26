const HOUR_MS = 60 * 60 * 1000;

const format = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Chicago',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** `2026-07-14 13:05`: local time in Chicago, without seconds and without an offset. */
export function toChicago(date: Date): string {
  const parts = new Map(format.formatToParts(date).map(({ type, value }) => [type, value]));
  const day = [parts.get('year'), parts.get('month'), parts.get('day')].join('-');
  return `${day} ${parts.get('hour')}:${parts.get('minute')}`;
}

/**
 * When the clocks go back, one hour happens twice. This returns the first of the
 * two. Text that is not a time gives an invalid date.
 */
export function fromChicago(text: string): Date {
  const asUtc = Date.parse(`${text.replace(' ', 'T')}:00Z`);
  if (Number.isNaN(asUtc)) return new Date(NaN);
  const summer = new Date(asUtc + 5 * HOUR_MS);
  return toChicago(summer) === text ? summer : new Date(asUtc + 6 * HOUR_MS);
}

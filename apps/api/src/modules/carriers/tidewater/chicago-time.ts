const HOUR_MS = 60 * 60 * 1000;

/** Behind UTC in summer and in winter. */
const OFFSETS_MS = [5 * HOUR_MS, 6 * HOUR_MS];

const chicago = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Chicago',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** `2026-07-14 13:05`, as Tidewater writes its times. Seconds are dropped. */
export function toChicagoTime(date: Date): string {
  const parts = Object.fromEntries(
    chicago.formatToParts(date).map(({ type, value }) => [type, value]),
  );
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
}

/**
 * The moment that a local time stands for. When the clocks go back, one hour happens
 * twice, and Tidewater does not say which one it means. The contract says the first.
 * Null when it is not a time.
 */
export function fromChicagoTime(text: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(text)) return null;
  const asUtc = Date.parse(`${text.replace(' ', 'T')}:00Z`);
  if (Number.isNaN(asUtc)) return null;
  // Summer time comes first, so it wins in the hour that happens twice.
  for (const offset of OFFSETS_MS) {
    const moment = new Date(asUtc + offset);
    if (toChicagoTime(moment) === text) return moment;
  }
  return null;
}

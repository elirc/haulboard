/** Rate cards, months and due dates change at midnight UTC. A day is a Date at that moment. */

export const DAY_MS = 24 * 60 * 60 * 1000;

export function parseDay(day: string): Date {
  return new Date(`${day}T00:00:00.000Z`);
}

export function formatDay(day: Date): string {
  return day.toISOString().slice(0, 10);
}

/** The first day of the month that a moment falls in. */
export function monthOf(moment: Date): Date {
  return new Date(Date.UTC(moment.getUTCFullYear(), moment.getUTCMonth(), 1));
}

/** The day that a moment falls on. */
export function dayOf(moment: Date): Date {
  return parseDay(formatDay(moment));
}

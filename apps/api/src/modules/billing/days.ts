/** Rate cards change at midnight UTC. A day is a Date at that moment. */

export function parseDay(day: string): Date {
  return new Date(`${day}T00:00:00.000Z`);
}

export function formatDay(day: Date): string {
  return day.toISOString().slice(0, 10);
}

/** The day that a moment falls on. */
export function dayOf(moment: Date): Date {
  return parseDay(formatDay(moment));
}

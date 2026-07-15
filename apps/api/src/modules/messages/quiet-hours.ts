const NIGHT_STARTS = 21;
const NIGHT_ENDS = 8;
const QUARTER_HOUR_MS = 15 * 60_000;

/**
 * `now`, or the end of the night when it is night in that time zone.
 *
 * Going forward in quarters of an hour asks the calendar every time, so a change to or
 * from summer time needs no special case. Some zones differ from UTC by 30 or 45 minutes.
 */
export function afterQuietHours(now: Date, timeZone: string): Date {
  const clock = new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', hourCycle: 'h23' });
  const isNight = (time: Date) => {
    const hour = Number(clock.format(time));
    return hour >= NIGHT_STARTS || hour < NIGHT_ENDS;
  };

  let time = now;
  while (isNight(time)) {
    time = new Date((Math.floor(time.getTime() / QUARTER_HOUR_MS) + 1) * QUARTER_HOUR_MS);
  }
  return time;
}

export interface Counters {
  calls: number;
  timeouts: number;
  errors: number;
  rateLimited: number;
  events: number;
  eventsSentTwice: number;
  eventsHeldBack: number;
  webhooksDelivered: number;
  /** Tries that got no 2xx in time. */
  webhooksFailed: number;
  /** Events that used up their retries. */
  eventsGivenUp: number;
}

export const newCounters = (): Counters => ({
  calls: 0,
  timeouts: 0,
  errors: 0,
  rateLimited: 0,
  events: 0,
  eventsSentTwice: 0,
  eventsHeldBack: 0,
  webhooksDelivered: 0,
  webhooksFailed: 0,
  eventsGivenUp: 0,
});

import type { CarrierEvent } from '../../carriers/carrier-adapter';

/** What is in the body of a webhook. */
export interface WebhookContent {
  events: CarrierEvent[];
  /** What is wrong with each event that we cannot read. */
  unreadable: string[];
}

export interface CardPayment {
  /** Ours, and the same on every try. The provider uses it to recognise a repeat. */
  id: string;
  /** The customer sees it on the card statement. */
  invoiceNumber: string;
  amountCents: number;
  currency: string;
  cardToken: string;
  /** 1 on the first try. */
  attempt: number;
}

export type PaymentResult =
  | { approved: true; providerId: string }
  /** Nothing was taken. The customer reads the reason. */
  | { approved: false; reason: string };

/** The company that takes card payments for us. Only the `payments` job calls it. */
export abstract class PaymentProvider {
  /**
   * Takes the money, or says why not. Throws when there was no answer: the money may be
   * taken or not. Then call it again with the same id. A payment that the provider already
   * has gets the same answer as before, and no money is taken twice.
   *
   * That is only true while the provider remembers the id: we count on 24 hours after the
   * first call. Look this up for a real provider, and change `REPEAT_SAFE_MS` to match.
   */
  abstract charge(payment: CardPayment, signal: AbortSignal): Promise<PaymentResult>;
}

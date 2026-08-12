import { TEST_CARDS } from '@haulboard/contracts';
import { Inject, Injectable } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../../config/config';
import { PaymentProvider, type CardPayment, type PaymentResult } from './payment-provider';

const [GOOD_CARD, REFUSED_CARD] = TEST_CARDS;

/**
 * Takes no money. The answer depends only on the card, so a repeat gets the same one.
 *
 * `PAYMENT_FAILURES` makes it fail: with `flaky` the answer to the first try of every
 * payment gets lost, with `down` there is never one.
 */
@Injectable()
export class MockPaymentProvider extends PaymentProvider {
  failures: AppConfig['PAYMENT_FAILURES'];

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    super();
    this.failures = config.PAYMENT_FAILURES;
  }

  async charge({ id, cardToken, attempt }: CardPayment): Promise<PaymentResult> {
    if (this.failures === 'down' || (this.failures === 'flaky' && attempt === 1)) {
      throw new Error('No answer from the provider');
    }
    if (cardToken === GOOD_CARD.token) return { approved: true, providerId: `mock-${id}` };
    const reason =
      cardToken === REFUSED_CARD.token ? 'The bank refused the card' : 'We do not know this card';
    return { approved: false, reason };
  }
}

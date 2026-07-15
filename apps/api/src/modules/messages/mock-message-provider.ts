import { Inject, Injectable, Logger } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../../config/config';
import { MessageProvider, MessageRejectedError, type ProviderMessage } from './message-provider';

/**
 * Sends nothing. The message is already in `outbound_messages`, so this adds a log line.
 *
 * `MESSAGE_FAILURES` makes it fail: `flaky` refuses the first try of every message, `down`
 * refuses everything. Whatever the setting, `bounce@...` and numbers ending in 555-0199
 * are rejected for good.
 */
@Injectable()
export class MockMessageProvider extends MessageProvider {
  private readonly logger = new Logger('MockMessages');
  failures: AppConfig['MESSAGE_FAILURES'];

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    super();
    this.failures = config.MESSAGE_FAILURES;
  }

  async send({ id, channel, recipient, template, attempt }: ProviderMessage): Promise<string> {
    if (recipient.startsWith('bounce@') || recipient.endsWith('5550199')) {
      throw new MessageRejectedError('The recipient does not exist');
    }
    if (this.failures === 'down' || (this.failures === 'flaky' && attempt === 1)) {
      throw new Error('The provider answered 503');
    }
    this.logger.log(`${channel} "${template}" to ${maskRecipient(recipient)}, message ${id}`);
    return `mock-${id}`;
  }
}

/** Enough to recognise in a log, without collecting addresses there. */
export function maskRecipient(recipient: string): string {
  const at = recipient.indexOf('@');
  return at > 0 ? `${recipient[0]}***${recipient.slice(at)}` : `***${recipient.slice(-4)}`;
}

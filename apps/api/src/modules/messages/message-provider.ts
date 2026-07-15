import type { MessageChannel } from '@haulboard/contracts';

export interface ProviderMessage {
  /** The same on every try, so that a provider can recognise a message it already has. */
  id: string;
  channel: MessageChannel;
  recipient: string;
  subject: string | null;
  body: string;
  template: string;
  /** 1 on the first try. */
  attempt: number;
}

/** The company that delivers our emails and texts. Only the `messages` job calls it. */
export abstract class MessageProvider {
  /** Returns the provider's own id for the message. Stop when `signal` says so. */
  abstract send(message: ProviderMessage, signal: AbortSignal): Promise<string>;
}

/** The provider will never deliver this message, so trying again cannot help. */
export class MessageRejectedError extends Error {
  override readonly name = 'MessageRejectedError';
}

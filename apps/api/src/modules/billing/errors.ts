import { DomainError } from '../../platform/http/errors';

/** We have no price for this. It is an answer, not a failure: offer something else. */
export class NoRateError extends DomainError {
  constructor(message: string) {
    super(422, 'no_rate', message);
  }
}

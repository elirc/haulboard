export type CarrierErrorKind = 'timeout' | 'unavailable' | 'rate_limited' | 'rejected';

export interface CarrierErrorOptions {
  mayHaveWorked?: boolean;
  retryAfterMs?: number | null;
  cause?: unknown;
}

/**
 * Whatever a carrier asks for, we try again after this time. Only a call can tell us that
 * the carrier is back, so a mistake in its answer must not keep us away for days.
 */
export const MAX_RETRY_AFTER_MS = 15 * 60 * 1000;

/** The four ways a call can fail, whatever the carrier. See ADR 0005. */
export abstract class CarrierError extends Error {
  abstract readonly kind: CarrierErrorKind;
  /** Trying again later can help. */
  readonly temporary: boolean = true;
  /**
   * We do not know whether the carrier did the work. After such an error on a write,
   * repeat it with the same reference. Do not start over with a new one.
   */
  mayHaveWorked: boolean;
  /** How long to leave the carrier alone, when we know it. At most `MAX_RETRY_AFTER_MS`. */
  readonly retryAfterMs: number | null;

  constructor(
    readonly carrierId: string,
    message: string,
    { mayHaveWorked = false, retryAfterMs = null, cause }: CarrierErrorOptions = {},
  ) {
    super(message, { cause });
    this.name = new.target.name;
    this.mayHaveWorked = mayHaveWorked;
    this.retryAfterMs = retryAfterMs === null ? null : Math.min(retryAfterMs, MAX_RETRY_AFTER_MS);
  }
}

/** No complete answer in time. */
export class CarrierTimeout extends CarrierError {
  override readonly kind = 'timeout';
}

/** The carrier is down, unreachable, or answers something we cannot read. */
export class CarrierUnavailable extends CarrierError {
  override readonly kind = 'unavailable';
}

/**
 * The wait after a refused login. The same login is refused again, and some carriers lock
 * an account after a few of those. Longer than any budget, so the client does not repeat
 * the call, and a job learns when to come back.
 */
export const LOGIN_RETRY_MS = 5 * 60 * 1000;

/** The carrier refused the call for now, and did nothing. */
export class CarrierRateLimited extends CarrierError {
  override readonly kind = 'rate_limited';
}

export interface Rejection {
  /** The carrier's own code, such as "ALREADY_COLLECTED". */
  code: string;
  /** For our staff. */
  message?: string;
}

/** The carrier understood the call and said no. Sending the same again cannot help. */
export class CarrierRejected extends CarrierError {
  override readonly kind = 'rejected';
  override readonly temporary = false;
  readonly code: string;

  constructor(carrierId: string, { code, message }: Rejection) {
    super(carrierId, `${carrierId} refused: ${message ? `${message} (${code})` : code}`);
    this.code = code;
  }
}

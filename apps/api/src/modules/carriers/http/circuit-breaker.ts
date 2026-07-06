export interface CircuitSettings {
  /** Failures in a row that open the circuit. */
  failures: number;
  /** How long no call goes out after that. */
  openMs: number;
}

/** "half_open" lets one call through, to see whether the carrier is back. */
export type CircuitState = 'closed' | 'open' | 'half_open';

/** How long to wait while another call is trying. */
const TRIAL_WAIT_MS = 1_000;

/**
 * Stops the calls to a carrier that keeps failing. We do not wait for answers that will
 * not come, and the carrier gets room to recover. Every process has its own breaker, so
 * the API and the worker each find out for themselves.
 */
export class CircuitBreaker {
  private failuresInARow = 0;
  /** When the next call may try. Null while the circuit is closed. */
  private retryAt: number | null = null;
  private trying = false;

  constructor(
    private readonly settings: CircuitSettings,
    private readonly now: () => number,
    private readonly onOpen: () => void = () => undefined,
  ) {}

  get state(): CircuitState {
    if (this.retryAt === null) return 'closed';
    return this.retryAt > this.now() ? 'open' : 'half_open';
  }

  /** 0 when a call may go out now. */
  waitMs(): number {
    if (this.retryAt === null) return 0;
    const left = this.retryAt - this.now();
    if (left > 0) return left;
    return this.trying ? TRIAL_WAIT_MS : 0;
  }

  /** Makes the call and remembers how it went. Check `waitMs()` first. */
  async run<T>(call: () => Promise<T>, isOutage: (error: unknown) => boolean): Promise<T> {
    const trial = this.retryAt !== null;
    if (trial) this.trying = true;
    try {
      const result = await call();
      this.answered(trial);
      return result;
    } catch (error) {
      if (isOutage(error)) this.failed(trial);
      else this.answered(trial);
      throw error;
    } finally {
      if (trial) this.trying = false;
    }
  }

  private answered(trial: boolean): void {
    if (this.isLate(trial)) return;
    this.failuresInARow = 0;
    this.retryAt = null;
  }

  private failed(trial: boolean): void {
    if (this.isLate(trial)) return;
    this.failuresInARow += 1;
    if (!trial && this.failuresInARow < this.settings.failures) return;
    this.retryAt = this.now() + this.settings.openMs;
    this.onOpen();
  }

  /** The call started before the circuit opened, so it says nothing about the carrier now. */
  private isLate(trial: boolean): boolean {
    return this.retryAt !== null && !trial;
  }
}

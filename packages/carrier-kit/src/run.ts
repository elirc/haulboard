import type { CarrierOptions, RunningCarrier } from './carrier';
import { failureSettingsFromEnv } from './failures';

/**
 * Runs a carrier as a service until it is told to stop. Reads `PORT` and the
 * `FAIL_*` variables; the rest comes from the carrier's own `main.ts`.
 */
export function runService(
  defaultPort: number,
  start: (options: CarrierOptions) => Promise<RunningCarrier>,
): void {
  const log = (message: string, details: object = {}) =>
    console.log(JSON.stringify({ time: new Date().toISOString(), message, ...details }));

  const main = async (): Promise<void> => {
    const port = Number(process.env.PORT ?? defaultPort);
    const failures = failureSettingsFromEnv(process.env);
    const carrier = await start({ port, host: '0.0.0.0', failures, log });
    log('listening', { port, failures });
    for (const signal of ['SIGINT', 'SIGTERM'] as const) {
      process.once(signal, () => void carrier.close().then(() => process.exit(0)));
    }
  };
  main().catch((error: unknown) => {
    console.error(error);
    process.exit(1);
  });
}

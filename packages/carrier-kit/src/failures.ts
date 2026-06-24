import { z } from 'zod';
import { ControlError } from './errors';
import type { RandomStreams } from './random';
import type { RateLimiter } from './rate-limiter';

const rate = z.number().min(0).max(1);

const settingsSchema = z.strictObject({
  latencyMs: z.number().int().min(0),
  timeoutRate: rate,
  errorRate: rate,
  rateLimitPerMinute: z.number().int().min(0),
  duplicateEventRate: rate,
  outOfOrderRate: rate,
  seed: z.number().int(),
});

/** Described in docs/carriers/README.md. */
export type FailureSettings = z.infer<typeof settingsSchema>;

export const NO_FAILURES: FailureSettings = {
  latencyMs: 0,
  timeoutRate: 0,
  errorRate: 0,
  rateLimitPerMinute: 0,
  duplicateEventRate: 0,
  outOfOrderRate: 0,
  seed: 0,
};

const VARIABLES: Record<keyof FailureSettings, string> = {
  latencyMs: 'FAIL_LATENCY_MS',
  timeoutRate: 'FAIL_TIMEOUT_RATE',
  errorRate: 'FAIL_ERROR_RATE',
  rateLimitPerMinute: 'FAIL_RATE_LIMIT',
  duplicateEventRate: 'FAIL_DUPLICATE_EVENTS',
  outOfOrderRate: 'FAIL_OUT_OF_ORDER',
  seed: 'FAIL_SEED',
};

/** Checks the result as well, so an unknown name or a rate of 5 is refused. */
export function changeSettings(current: FailureSettings, change: unknown): FailureSettings {
  const result = settingsSchema.safeParse({ ...current, ...(change as Partial<FailureSettings>) });
  if (!result.success) throw new ControlError(422, z.prettifyError(result.error));
  return result.data;
}

export function failureSettingsFromEnv(env: NodeJS.ProcessEnv): FailureSettings {
  const change: Record<string, number> = {};
  for (const [setting, variable] of Object.entries(VARIABLES)) {
    if (env[variable]) change[setting] = Number(env[variable]);
  }
  return changeSettings(NO_FAILURES, change);
}

export type Fate =
  | { kind: 'answered' }
  | { kind: 'rate_limited'; retryAfterMs: number }
  | { kind: 'server_error' }
  /** The caller never hears back. `processed` says whether the work was done. */
  | { kind: 'silence'; processed: boolean };

/** Decides what happens to one call. */
export function decideFate(
  settings: FailureSettings,
  random: RandomStreams,
  limiter: RateLimiter | null,
  now: Date,
): Fate {
  // Refused calls draw no random numbers. The limit depends on the clock, and
  // the other failures should not.
  const retryAfterMs = limiter?.take(settings.rateLimitPerMinute, now) ?? 0;
  if (retryAfterMs > 0) return { kind: 'rate_limited', retryAfterMs };

  // Always three draws, so that changing one rate leaves the others in place.
  const calls = random.stream('calls');
  const silence = calls.chance(settings.timeoutRate);
  const error = calls.chance(settings.errorRate);
  const processed = calls.chance(0.5);
  if (silence) return { kind: 'silence', processed };
  if (error) return { kind: 'server_error' };
  return { kind: 'answered' };
}

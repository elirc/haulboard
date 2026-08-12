import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: z.string().default('postgresql://haulboard:haulboard@localhost:5470/haulboard'),
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).default(20),
  REDIS_URL: z.string().default('redis://localhost:6470'),
  API_PORT: z.coerce.number().int().default(3400),
  WEB_ORIGIN: z.string().default('http://localhost:5400'),
  /**
   * How many proxies of ours stand in front of the API. One: the nginx of the web
   * container. Too high, and callers can choose the address that we limit and audit.
   * Too low, and all of them share the address of a proxy.
   */
  TRUSTED_PROXY_COUNT: z.coerce.number().int().min(0).default(1),
  /** "memory" runs jobs inside the process. Tests use it; nothing else should. */
  JOB_DRIVER: z.enum(['bullmq', 'memory']).default('bullmq'),
  OUTBOX_INTERVAL_MS: z.coerce.number().int().min(100).default(1000),
  /** How the mock email and SMS provider fails. See MockMessageProvider. */
  MESSAGE_FAILURES: z.enum(['none', 'flaky', 'down']).default('none'),
  /** How the mock payment provider fails. See MockPaymentProvider. */
  PAYMENT_FAILURES: z.enum(['none', 'flaky', 'down']).default('none'),

  PRONGHORN_URL: z.string().default('http://localhost:4701'),
  PRONGHORN_API_KEY: z.string().default('dev-pronghorn-key'),
  PRONGHORN_WEBHOOK_SECRET: z.string().default('dev-pronghorn-webhook-secret'),
  TIDEWATER_URL: z.string().default('http://localhost:4702'),
  TIDEWATER_USER: z.string().default('haulboard'),
  TIDEWATER_PASSWORD: z.string().default('dev-tidewater-password'),
  KESTREL_URL: z.string().default('http://localhost:4703'),
  KESTREL_CLIENT_ID: z.string().default('haulboard'),
  KESTREL_CLIENT_SECRET: z.string().default('dev-kestrel-secret'),
  KESTREL_WEBHOOK_SECRET: z.string().default('dev-kestrel-webhook-secret'),
});

export type AppConfig = z.infer<typeof schema>;

/** Injection token for AppConfig. */
export const APP_CONFIG = Symbol('APP_CONFIG');

export function loadConfig(): AppConfig {
  const envFile = resolve(process.cwd(), '../../.env');
  if (process.env.NODE_ENV !== 'test' && existsSync(envFile)) process.loadEnvFile(envFile);
  const result = schema.safeParse(process.env);
  if (!result.success) {
    throw new Error(`Invalid configuration:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}

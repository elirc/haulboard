import { createHmac, randomBytes } from 'node:crypto';

export const newSecret = (): string => `hbws_${randomBytes(32).toString('base64url')}`;

/**
 * The time is part of what we sign, so a receiver can refuse a copy that somebody recorded
 * and sends again later. One `v1` for each secret.
 */
export function signatureHeader(secrets: string[], body: string, now: Date): string {
  const time = Math.floor(now.getTime() / 1000);
  const signatures = secrets.map((secret) => {
    const hmac = createHmac('sha256', secret).update(`${time}.${body}`);
    return `v1=${hmac.digest('hex')}`;
  });
  return [`t=${time}`, ...signatures].join(',');
}

import { createHash, randomBytes } from 'node:crypto';

/** 256 random bits. The caller hands it out once; the database only gets the hash. */
export function newToken(): string {
  return randomBytes(32).toString('base64url');
}

/** Tokens are long and random, so a fast hash without salt is enough. */
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

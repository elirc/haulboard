import { z } from 'zod';
import { pageQuerySchema } from './common';

export const API_SCOPES = ['read', 'write'] as const;
export type ApiScope = (typeof API_SCOPES)[number];

/** Keys of one account that work at the same time. Each key has its own rate limit. */
export const MAX_ACTIVE_API_KEYS = 10;

/** `POST /api/api-keys`, for customers. */
export const createApiKeySchema = z.object({
  /** Where the customer uses it: "Warehouse system". */
  name: z.string().trim().min(1).max(60),
  /** `write` does not include `read`. */
  scopes: z
    .array(z.enum(API_SCOPES))
    .min(1)
    .transform((scopes) => API_SCOPES.filter((scope) => scopes.includes(scope))),
});
export type CreateApiKeyRequest = z.input<typeof createApiKeySchema>;
export type CreateApiKeyInput = z.output<typeof createApiKeySchema>;

/** `GET /api/api-keys`, newest first, with the revoked ones. */
export const listApiKeysQuerySchema = pageQuerySchema.extend({
  /** For admins. Ignored for customers. */
  customerId: z.uuid().optional(),
});
export type ListApiKeysQuery = z.output<typeof listApiKeysQuerySchema>;

export interface ApiKeyView {
  id: string;
  customerId: string;
  name: string;
  /** To find a key again: the last four characters. */
  lastFour: string;
  scopes: ApiScope[];
  createdBy: { id: string; name: string };
  createdAt: string;
  /** Up to a minute behind. Null when it was never used. */
  lastUsedAt: string | null;
  revokedAt: string | null;
}

/** The answer to creating a key. No other answer has the whole key in it. */
export interface CreatedApiKey extends ApiKeyView {
  key: string;
}

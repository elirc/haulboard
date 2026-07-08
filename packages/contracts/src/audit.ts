import { z } from 'zod';
import { pageQuerySchema } from './common';

const instant = z.iso.datetime({ offset: true }).transform((value) => new Date(value));

export const auditQuerySchema = pageQuerySchema.extend({
  action: z.string().max(100).optional(),
  entityType: z.string().max(100).optional(),
  entityId: z.string().max(100).optional(),
  /** Admins only. Customers do not see who did something, so they cannot ask for it. */
  actorId: z.string().max(100).optional(),
  /** Staff only. Customers always get their own account. */
  customerId: z.uuid().optional(),
  /** Included. */
  from: instant.optional(),
  /** Not included. */
  to: instant.optional(),
});
export type AuditQuery = z.infer<typeof auditQuerySchema>;

export interface AuditActor {
  type: 'user' | 'api_key' | 'system';
  /** Customers do not see which of our staff did something: `id` and `name` are null. */
  id: string | null;
  name: string | null;
}

export interface AuditLogEntry {
  id: string;
  createdAt: string;
  action: string;
  entity: { type: string; id: string };
  customerId: string | null;
  actor: AuditActor;
  /** Null for customers when someone outside their account did it. So is `ip`. */
  details: Record<string, unknown> | null;
  ip: string | null;
}

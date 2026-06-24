import { z } from 'zod';

export const ROLES = ['customer', 'dispatcher', 'warehouse', 'driver', 'billing', 'admin'] as const;
export type Role = (typeof ROLES)[number];

/** Roles that work for us and see every customer account. */
export const STAFF_ROLES: readonly Role[] = ['dispatcher', 'warehouse', 'billing', 'admin'];

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email()),
  password: z.string().min(1).max(200),
});
export type LoginInput = z.infer<typeof loginSchema>;

export interface CurrentUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  customerId: string | null;
}

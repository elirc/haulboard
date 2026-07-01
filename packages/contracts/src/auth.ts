import { z } from 'zod';

export const ROLES = ['customer', 'dispatcher', 'warehouse', 'driver', 'billing', 'admin'] as const;
export type Role = (typeof ROLES)[number];

/** Roles that work for us and see every customer account. */
export const STAFF_ROLES: readonly Role[] = ['dispatcher', 'warehouse', 'billing', 'admin'];

export const emailSchema = z.string().trim().toLowerCase().max(254).pipe(z.email());

/** For passwords that people choose. Sign-in accepts whatever was stored before. */
export const newPasswordSchema = z.string().min(12).max(200);

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(200),
});
export type LoginInput = z.infer<typeof loginSchema>;

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(200),
  newPassword: newPasswordSchema,
});
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;

/** The token comes from the link that an admin passes on. It works once. */
export const setPasswordSchema = z.object({
  token: z.string().min(1).max(100),
  password: newPasswordSchema,
});
export type SetPasswordInput = z.infer<typeof setPasswordSchema>;

export interface CurrentUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  customerId: string | null;
}

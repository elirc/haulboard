import { z } from 'zod';
import { emailSchema, ROLES, type CurrentUser } from './auth';
import { pageQuerySchema } from './common';

/** `pending` users have to set a password before they can sign in. */
export const USER_STATES = ['pending', 'active', 'disabled'] as const;
export type UserState = (typeof USER_STATES)[number];

export interface UserSummary extends CurrentUser {
  state: UserState;
  createdAt: string;
}

export const userQuerySchema = pageQuerySchema.extend({
  /** Part of the name or the email. */
  q: z.string().trim().max(100).optional(),
  role: z.enum(ROLES).optional(),
  state: z.enum(USER_STATES).optional(),
  customerId: z.uuid().optional(),
});
export type UserQuery = z.infer<typeof userQuerySchema>;

export const inviteUserSchema = z
  .object({
    email: emailSchema,
    name: z.string().trim().min(1).max(120),
    role: z.enum(ROLES),
    customerId: z.uuid().optional(),
  })
  .refine(({ role, customerId }) => (role === 'customer') === (customerId !== undefined), {
    path: ['customerId'],
    message: 'Needed for the customer role, and only there',
  });
export type InviteUserInput = z.infer<typeof inviteUserSchema>;

/** A login never moves between a customer account and our own staff. */
export const changeRoleSchema = z.object({
  role: z.enum(ROLES).exclude(['customer']),
});
export type ChangeRoleInput = z.infer<typeof changeRoleSchema>;

/** The answer to an invitation or a reset. The link is shown once and cannot be read again. */
export interface SetPasswordInvitation {
  user: UserSummary;
  setPasswordUrl: string;
  expiresAt: string;
}

import type { User } from '@haulboard/db';
import type { NewEmail } from '../messages/messages.service';
import { LINK_LIFETIME_HOURS, type SetPasswordLink } from './passwords.service';

/** Why somebody gets a link to choose a password. Also the name of the text, for support. */
export const LINK_REASONS = ['user.invited', 'user.password_reset'] as const;
export type LinkReason = (typeof LINK_REASONS)[number];

export function passwordEmail(
  user: Pick<User, 'id' | 'name' | 'email' | 'customerId'>,
  { setPasswordUrl }: SetPasswordLink,
  reason: LinkReason,
): NewEmail {
  const invited = reason === 'user.invited';
  return {
    channel: 'email',
    recipient: user.email,
    userId: user.id,
    customerId: user.customerId,
    template: reason,
    subject: invited ? 'Welcome to Haulboard' : 'Choose a new password',
    body: [
      `Hello ${user.name},`,
      invited
        ? 'You now have a login for Haulboard. Choose a password to start:'
        : 'Your old password for Haulboard no longer works. Choose a new one:',
      setPasswordUrl,
      `The link works once, for ${LINK_LIFETIME_HOURS} hours. If it has expired, ask for a new one.`,
    ].join('\n\n'),
    secret: true,
  };
}

import type { NotificationText } from './notification-text';

/** One text message. Longer ones are sent, and paid for, as several. */
const SMS_LENGTH = 160;

export function shipmentEmail(
  text: NotificationText,
  recipient: { name: string; shipmentUrl: string },
): { subject: string; body: string } {
  const lines = [
    `Hello ${recipient.name},`,
    sentence(text),
    `See the shipment: ${recipient.shipmentUrl}`,
    'You can choose which emails you get in your notification settings.',
  ];
  return { subject: text.title, body: lines.join('\n\n') };
}

/** Three dots and not "…", which would leave room for only 70 characters per text. */
export function shipmentSms(text: NotificationText): string {
  const sms = `Haulboard: ${sentence(text)}`;
  return sms.length <= SMS_LENGTH ? sms : `${sms.slice(0, SMS_LENGTH - 3)}...`;
}

function sentence({ title, body }: NotificationText): string {
  return body ? `${title}: ${body}` : `${title}.`;
}

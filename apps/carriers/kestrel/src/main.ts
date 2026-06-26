import { runService } from '@haulboard/carrier-kit';
import { startKestrel } from './kestrel';

const {
  KESTREL_CLIENT_ID: clientId,
  KESTREL_CLIENT_SECRET: clientSecret,
  KESTREL_WEBHOOK_SECRET: webhookSecret,
  KESTREL_WEBHOOK_URL: url = 'http://localhost:3400/webhooks/carriers/kestrel',
} = process.env;

runService(4703, (options) =>
  startKestrel({ ...options, clientId, clientSecret, webhookSecret, webhooks: { url } }),
);

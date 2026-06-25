import { runService } from '@haulboard/carrier-kit';
import { startPronghorn } from './pronghorn';

const {
  PRONGHORN_API_KEY: apiKey,
  PRONGHORN_WEBHOOK_SECRET: webhookSecret,
  PRONGHORN_WEBHOOK_URL: url = 'http://localhost:3400/webhooks/carriers/pronghorn',
} = process.env;

runService(4701, (options) =>
  startPronghorn({ ...options, apiKey, webhookSecret, webhooks: { url } }),
);

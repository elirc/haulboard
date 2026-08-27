import type { INestApplication } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { IncomingMessage } from 'node:http';
import { APP_CONFIG, type AppConfig } from './config/config';
import { nameBodyErrors } from './platform/http/body-errors';
import { correlationMiddleware } from './platform/http/correlation';
import { ErrorFilter } from './platform/http/error.filter';
import { bigintAsString } from './platform/http/json';

/** Shared by `main.ts` and the integration tests, so both run the same HTTP setup. */
export function configureHttp(app: INestApplication): void {
  const config = app.get<AppConfig>(APP_CONFIG);
  const express = app as NestExpressApplication;
  express.disable('x-powered-by');
  // Every proxy adds the address it was called from to the end of X-Forwarded-For. What
  // stands before the entries of our own proxies was written by the caller.
  express.set('trust proxy', config.TRUSTED_PROXY_COUNT);
  express.set('json replacer', bigintAsString);
  // Webhooks stay bytes. The signature covers those, and nobody parses the body of a
  // stranger before it is checked. It has to come first: one parser reads a body.
  express.useBodyParser('raw', { type: isWebhook, limit: '1mb' });
  express.useBodyParser('json', { limit: '1mb' });
  app.use(nameBodyErrors);
  app.use(correlationMiddleware);
  app.use(cookieParser());
  app.useGlobalFilters(new ErrorFilter());
  app.enableCors({ origin: config.WEB_ORIGIN, credentials: true });
  app.enableShutdownHooks();
}

const isWebhook = (req: IncomingMessage): boolean => req.url?.startsWith('/webhooks/') ?? false;

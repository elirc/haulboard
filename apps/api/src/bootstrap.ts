import type { INestApplication } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { APP_CONFIG, type AppConfig } from './config/config';
import { correlationMiddleware } from './platform/http/correlation';
import { ErrorFilter } from './platform/http/error.filter';
import { bigintAsString } from './platform/http/json';

/** Shared by `main.ts` and the integration tests, so both run the same HTTP setup. */
export function configureHttp(app: INestApplication): void {
  const config = app.get<AppConfig>(APP_CONFIG);
  const express = app as NestExpressApplication;
  express.disable('x-powered-by');
  // The web container proxies to us, so the caller's address is in X-Forwarded-For.
  express.set('trust proxy', 'loopback, linklocal, uniquelocal');
  express.set('json replacer', bigintAsString);
  express.useBodyParser('json', { limit: '1mb' });
  app.use(correlationMiddleware);
  app.use(cookieParser());
  app.useGlobalFilters(new ErrorFilter());
  app.enableCors({ origin: config.WEB_ORIGIN, credentials: true });
  app.enableShutdownHooks();
}

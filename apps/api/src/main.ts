import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { configureHttp } from './bootstrap';
import { APP_CONFIG, type AppConfig } from './config/config';
import { JsonLogger } from './platform/http/json-logger';

async function main(): Promise<void> {
  // rawBody keeps the exact bytes, which webhook signatures are computed over.
  const app = await NestFactory.create(AppModule, { logger: new JsonLogger(), rawBody: true });
  configureHttp(app);
  const { API_PORT } = app.get<AppConfig>(APP_CONFIG);
  await app.listen(API_PORT);
  new Logger('Main').log(`API listening on ${API_PORT}`);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});

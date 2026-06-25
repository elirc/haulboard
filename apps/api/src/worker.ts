import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { JsonLogger } from './platform/http/json-logger';
import { ProcessorRegistry } from './platform/jobs/processor-registry';

async function main(): Promise<void> {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: new JsonLogger() });
  app.enableShutdownHooks();
  const processors = app.get(ProcessorRegistry);
  await processors.startAll();
  new Logger('Worker').log(`Worker running ${processors.queues().length} queues`);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});

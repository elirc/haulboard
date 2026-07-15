import type { Role } from '@haulboard/contracts';
import { hashPassword, type PrismaClient } from '@haulboard/db';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../../src/app.module';
import { configureHttp } from '../../src/bootstrap';
import { JobQueue } from '../../src/platform/jobs/job-queue';
import type { MemoryJobQueue } from '../../src/platform/jobs/memory-job-queue';
import { ProcessorRegistry } from '../../src/platform/jobs/processor-registry';
import { EventConsumers } from '../../src/platform/outbox/event-consumers';
import { PrismaService } from '../../src/platform/prisma/prisma.service';

const PASSWORD = 'correct horse battery staple';
let passwordHash: Promise<string> | undefined;

export interface TestApp {
  app: NestExpressApplication;
  prisma: PrismaClient;
  jobs: MemoryJobQueue;
  /**
   * Relays committed events and runs every job, until nothing is left. Throws when a
   * job fails for good, unless the test expects that.
   */
  settle(options?: { allowFailures?: boolean }): Promise<void>;
  createCustomer(name?: string): Promise<{ id: string; code: string }>;
  /** A signed-in client. `as('customer', customerId)` acts for that account. */
  as(role: Role, customerId?: string): Promise<TestClient>;
  anonymous(): ReturnType<typeof request>;
  close(): Promise<void>;
}

export interface TestClient {
  userId: string;
  email: string;
  get(url: string): request.Test;
  post(url: string, body?: object): request.Test;
  put(url: string, body?: object): request.Test;
  patch(url: string, body?: object): request.Test;
  delete(url: string): request.Test;
}

export interface TestAppOptions {
  /**
   * The event consumers that take part, by name. All of them when left out. Name yours when
   * your events are made up, for example about a shipment that is not in the database.
   */
  consumers?: string[];
}

/** The whole application against a real database, with jobs held in memory. */
export async function createTestApp({ consumers }: TestAppOptions = {}): Promise<TestApp> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>({
    rawBody: true,
    logger: ['error', 'fatal'],
  });
  configureHttp(app);
  await app.init();
  await app.get(ProcessorRegistry).startAll();
  if (consumers) {
    const registry = app.get(EventConsumers);
    const everyone = registry.interestedIn.bind(registry);
    registry.interestedIn = (type) => everyone(type).filter((name) => consumers.includes(name));
  }

  const prisma = app.get(PrismaService).client;
  const jobs = app.get<MemoryJobQueue>(JobQueue);
  const server = app.getHttpServer();
  for (const id of ['pronghorn', 'tidewater', 'kestrel', 'own_fleet']) {
    await prisma.carrier.upsert({ where: { id }, create: { id, name: id }, update: {} });
  }

  // Test files run one after the other. What an earlier one left in the outbox is not ours.
  await prisma.outboxEvent.updateMany({
    where: { publishedAt: null },
    data: { publishedAt: new Date() },
  });

  const settle: TestApp['settle'] = async ({ allowFailures = false } = {}) => {
    const failedBefore = jobs.failed.length;
    for (let round = 0; round < 20; round++) {
      await jobs.tick('outbox-relay');
      await jobs.drain();
      const left = await prisma.outboxEvent.count({ where: { publishedAt: null } });
      const failed = jobs.failed[failedBefore];
      if (failed && !allowFailures) {
        throw new Error(`Job ${failed.queue}/${failed.name} failed`, { cause: failed.error });
      }
      if (left === 0) return;
    }
    throw new Error('The outbox did not empty');
  };

  return {
    app,
    prisma,
    jobs,
    settle,
    async createCustomer(name = 'Test customer') {
      const code = `T${randomUUID().slice(0, 8).toUpperCase()}`;
      return prisma.customer.create({
        data: { code, name, billingEmail: `${code.toLowerCase()}@customer.example` },
      });
    },
    async as(role, customerId) {
      passwordHash ??= hashPassword(PASSWORD);
      const email = `${role}-${randomUUID()}@test.example`;
      const user = await prisma.user.create({
        data: { email, name: role, role, customerId, passwordHash: await passwordHash },
      });
      const agent = request.agent(server);
      await agent.post('/api/auth/login').send({ email, password: PASSWORD }).expect(200);
      return {
        userId: user.id,
        email,
        get: (url) => agent.get(url),
        post: (url, body) => agent.post(url).send(body),
        put: (url, body) => agent.put(url).send(body),
        patch: (url, body) => agent.patch(url).send(body),
        delete: (url) => agent.delete(url),
      };
    },
    anonymous: () => request(server),
    close: () => app.close(),
  };
}

export const TEST_PASSWORD = PASSWORD;

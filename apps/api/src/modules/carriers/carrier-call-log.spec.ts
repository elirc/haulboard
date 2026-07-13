import type { PrismaService } from '../../platform/prisma/prisma.service';
import { CarrierCallLog, type CallRecord } from './carrier-call-log';

const call: CallRecord = {
  carrierId: 'pronghorn',
  operation: 'get_rates',
  attempt: 1,
  outcome: 'ok',
  httpStatus: 200,
  startedAt: new Date(),
  durationMs: 12,
};

describe('CarrierCallLog', () => {
  const logWith = (create: () => Promise<unknown>) =>
    new CarrierCallLog({ client: { carrierCall: { create } } } as unknown as PrismaService);

  it('does not wait for a database that does not answer', async () => {
    const log = logWith(() => new Promise(() => undefined));
    await expect(log.record(call)).resolves.toBeUndefined();
  });

  it('does not fail when the row cannot be written', async () => {
    const log = logWith(() => Promise.reject(new Error('The database is down')));
    await expect(log.record(call)).resolves.toBeUndefined();
  });
});

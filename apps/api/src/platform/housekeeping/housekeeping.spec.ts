import { Logger } from '@nestjs/common';
import { MemoryJobQueue } from '../jobs/memory-job-queue';
import { ProcessorRegistry } from '../jobs/processor-registry';
import { Housekeeping } from './housekeeping';

/** A table with this many old rows. */
const table = (name: string, oldRows: number) => {
  let left = oldRows;
  const deleteBatch = jest.fn(async (_now: Date, limit: number) => {
    const deleted = Math.min(left, limit);
    left -= deleted;
    return deleted;
  });
  return { table: name, deleteBatch, left: () => left };
};

describe('Housekeeping', () => {
  let housekeeping: Housekeeping;

  beforeAll(() => Logger.overrideLogger(false));
  beforeEach(() => {
    housekeeping = new Housekeeping(new ProcessorRegistry(new MemoryJobQueue()));
  });

  it('works through a table in batches', async () => {
    const events = table('events', 2500);
    housekeeping.register(events);
    await housekeeping.handle();
    expect(events.left()).toBe(0);
    expect(events.deleteBatch.mock.calls.map(([, limit]) => limit)).toEqual([1000, 1000, 1000]);
  });

  it('stops when the last batch was exactly full', async () => {
    const events = table('events', 1000);
    housekeeping.register(events);
    await housekeeping.handle();
    expect(events.deleteBatch).toHaveBeenCalledTimes(2);
  });

  it('goes on with the other tables when one fails, and then fails itself', async () => {
    const broken = {
      table: 'broken',
      deleteBatch: async () => Promise.reject(new Error('locked')),
    };
    const sessions = table('sessions', 3);
    housekeeping.register(broken);
    housekeeping.register(sessions);
    await expect(housekeeping.handle()).rejects.toThrow('Could not delete old rows of broken');
    expect(sessions.left()).toBe(0);
  });
});

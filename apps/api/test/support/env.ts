import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.NODE_ENV = 'test';
process.env.STORAGE_DIR = join(tmpdir(), `haulboard-test-${process.pid}`);
process.env.DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? 'postgresql://haulboard:haulboard@localhost:5470/haulboard_test';
process.env.JOB_DRIVER ??= 'memory';
// The receivers of the webhook tests run on this machine.
process.env.WEBHOOK_TARGETS = 'any';

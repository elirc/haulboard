import type { JobOptions } from '../../../platform/jobs/job-queue';

export const LABEL_QUEUE = 'carrier-labels';

export interface LabelJob {
  legId: string;
  /** Of the request behind it, for the logs and the call log. */
  correlationId: string | null;
  /** How often we have already looked for a document that was not there yet. */
  checks: number;
}

/** Eight tries in a little over an hour. After that, a person has to look at it. */
export const LABEL_TRIES: JobOptions = { attempts: 8, backoffMs: 30_000 };

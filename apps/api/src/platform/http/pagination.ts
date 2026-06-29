import type { Page } from '@haulboard/contracts';
import { InvalidInputError } from './errors';

/**
 * Position in a list ordered by `createdAt` and then `id`, both descending.
 * The id breaks ties, so rows with the same time are neither lost nor repeated.
 */
export interface Cursor {
  createdAt: Date;
  id: string;
}

export function encodeCursor({ createdAt, id }: Cursor): string {
  return Buffer.from(`${createdAt.toISOString()}|${id}`).toString('base64url');
}

export function decodeCursor(cursor: string): Cursor {
  const [time, id] = Buffer.from(cursor, 'base64url').toString('utf8').split('|');
  const createdAt = new Date(time ?? '');
  if (!id || Number.isNaN(createdAt.getTime())) throw new InvalidInputError('Unknown cursor');
  return { createdAt, id };
}

/**
 * Prisma filter for the rows after the cursor. It sits under `AND`, so it can be
 * spread next to a filter that has an `OR` of its own.
 */
export function afterCursor(cursor: string | undefined) {
  if (!cursor) return {};
  const { createdAt, id } = decodeCursor(cursor);
  return { AND: [{ OR: [{ createdAt: { lt: createdAt } }, { createdAt, id: { lt: id } }] }] };
}

/** Ask the database for `limit + 1` rows, then pass them here. */
export function toPage<T extends Cursor>(rows: T[], limit: number): Page<T> {
  const items = rows.slice(0, limit);
  const last = items.at(-1);
  return { items, nextCursor: rows.length > limit && last ? encodeCursor(last) : null };
}

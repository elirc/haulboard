import type { Page } from '@haulboard/contracts';
import { z } from 'zod';
import { InvalidInputError } from './errors';

const uuid = z.uuid();

/**
 * Position in a list ordered by `createdAt` and then `id`, both in the same direction.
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

/** Lists are newest first. A queue is the other way round: what waits longest comes first. */
export type ListOrder = 'desc' | 'asc';

/**
 * Prisma filter for the rows after the cursor, in a table with a uuid key. It sits
 * under `AND`, so it can be spread next to a filter that has an `OR` of its own.
 */
export function afterCursor(cursor: string | undefined, order: ListOrder = 'desc') {
  return rowsAfter(cursor, order, (id) => {
    if (!uuid.safeParse(id).success) throw new InvalidInputError('Unknown cursor');
    return id;
  });
}

/** The same for tables with a bigint key. */
export function afterBigintCursor(cursor: string | undefined) {
  return rowsAfter(cursor, 'desc', (id) => {
    if (!/^\d{1,18}$/.test(id)) throw new InvalidInputError('Unknown cursor');
    return BigInt(id);
  });
}

function rowsAfter<Id>(cursor: string | undefined, order: ListOrder, parseId: (id: string) => Id) {
  if (!cursor) return {};
  const { createdAt, id: rawId } = decodeCursor(cursor);
  const after = <T>(value: T) => (order === 'asc' ? { gt: value } : { lt: value });
  const id = after(parseId(rawId));
  return { AND: [{ OR: [{ createdAt: after(createdAt) }, { createdAt, id }] }] };
}

/** Ask the database for `limit + 1` rows, then pass them here. */
export function toPage<T extends Cursor>(rows: T[], limit: number): Page<T> {
  const items = rows.slice(0, limit);
  const last = items.at(-1);
  return { items, nextCursor: rows.length > limit && last ? encodeCursor(last) : null };
}

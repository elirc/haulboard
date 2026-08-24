import { afterBigintCursor, afterCursor, decodeCursor, encodeCursor, toPage } from './pagination';

const row = (id: string, minute: number) => ({
  id,
  createdAt: new Date(Date.UTC(2026, 5, 1, 12, minute)),
});

describe('pagination', () => {
  it('reads back its own cursors', () => {
    const cursor = { id: 'abc', createdAt: new Date('2026-06-01T12:00:00.123Z') };
    expect(decodeCursor(encodeCursor(cursor))).toEqual(cursor);
  });

  it('has a next cursor only when there is another row', () => {
    const rows = [row('c', 3), row('b', 2), row('a', 1)];
    expect(toPage(rows, 3).nextCursor).toBeNull();

    const page = toPage(rows, 2);
    expect(page.items.map((r) => r.id)).toEqual(['c', 'b']);
    expect(decodeCursor(page.nextCursor!).id).toBe('b');
  });

  it('uses the id to break ties', () => {
    const id = '3f0e8a52-6c1d-4b8e-9a57-2d1f0c4b7e61';
    const cursor = encodeCursor(row(id, 2));
    expect(afterCursor(cursor)).toEqual({
      AND: [
        {
          OR: [
            { createdAt: { lt: row('b', 2).createdAt } },
            { createdAt: row('b', 2).createdAt, id: { lt: id } },
          ],
        },
      ],
    });
  });

  it('goes on with newer rows in a list that starts with the oldest', () => {
    const id = '3f0e8a52-6c1d-4b8e-9a57-2d1f0c4b7e61';
    const { createdAt } = row(id, 2);
    expect(afterCursor(encodeCursor(row(id, 2)), 'asc')).toEqual({
      AND: [{ OR: [{ createdAt: { gt: createdAt } }, { createdAt, id: { gt: id } }] }],
    });
  });

  it('compares bigint keys as numbers', () => {
    const cursor = encodeCursor(row('42', 2));
    expect(afterBigintCursor(cursor)).toMatchObject({
      AND: [{ OR: [{}, { createdAt: row('42', 2).createdAt, id: { lt: 42n } }] }],
    });
  });

  it('rejects a cursor it did not make', () => {
    expect(() => decodeCursor('nonsense')).toThrow('Unknown cursor');
    expect(() => afterCursor(encodeCursor(row('nonsense', 2)))).toThrow('Unknown cursor');
    expect(() => afterBigintCursor(encodeCursor(row('b', 2)))).toThrow('Unknown cursor');
  });
});

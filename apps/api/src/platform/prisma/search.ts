/**
 * Prisma filters for text in any case. Both are ILIKE underneath, so `%` and `_` have to be
 * escaped or they match anything.
 */
const escaped = (text: string) => text.replace(/[\\%_]/g, '\\$&');

export const containsText = (text: string) => ({
  contains: escaped(text),
  mode: 'insensitive' as const,
});

export const equalsText = (text: string) => ({
  equals: escaped(text),
  mode: 'insensitive' as const,
});

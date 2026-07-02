/**
 * Prisma filter for "contains this text", in any case. `contains` is LIKE underneath,
 * so `%` and `_` have to be escaped or they match anything.
 */
export function containsText(text: string) {
  return { contains: text.replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' as const };
}

/** JSON replacer. Ids of append-only tables are bigint, which JSON does not know. */
export function bigintAsString(_key: string, value: unknown): unknown {
  return typeof value === 'bigint' ? value.toString() : value;
}

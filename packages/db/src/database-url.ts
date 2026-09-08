export function databaseUrl(): string {
  return process.env.DATABASE_URL ?? 'postgresql://haulboard:haulboard@localhost:5470/haulboard';
}

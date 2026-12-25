import { CANCELLATION_FEE_CENTS } from '@haulboard/contracts';
import { Client } from 'pg';
import { databaseUrl } from '../database-url';
import { hashPassword } from '../password';
import { DEV_PASSWORD } from '../seed/dev-password';
import { check } from './checks';
import { fillSteps } from './fill';
import { planSteps } from './plan';
import { readOptions } from './run';

const COUNTED = [
  'customers',
  'warehouses',
  'drivers',
  'shipments',
  'parcels',
  'shipment_status_history',
  'tracking_events',
  'routes',
  'route_stops',
  'orders',
  'stock_levels',
  'stock_movements',
  'charges',
  'invoices',
];

/**
 * Fills a fresh database with a year of work, for measuring queries and migrations. All of it
 * is one transaction: when something fails, the database is as before.
 */
async function main(): Promise<void> {
  const options = readOptions(process.argv.slice(2));
  const run = {
    ...options,
    passwordHash: await hashPassword(DEV_PASSWORD),
    cancellationFeeCents: CANCELLATION_FEE_CENTS,
  };
  const client = new Client({ connectionString: databaseUrl() });
  await client.connect();
  try {
    await assertFresh(client);
    console.log(
      `${run.shipments} shipments in the year before ${run.until}, with the seed ${run.seed}`,
    );
    await client.query('BEGIN');
    try {
      for (const { name, sql } of [...planSteps(run), ...fillSteps(run)]) {
        await timed(name, () => client.query(sql));
      }
      await timed('check', async () => {
        await client.query('DROP SCHEMA volume_seed CASCADE; ANALYZE;');
        await check(client);
      });
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    }
    await timed('vacuum', () => client.query('VACUUM (ANALYZE)'));
    await report(client);
  } finally {
    await client.end();
  }
}

async function assertFresh(client: Client): Promise<void> {
  const { rows } = await client.query<{ has_prices: boolean; has_shipments: boolean }>(`
    SELECT EXISTS (SELECT 1 FROM rate_cards WHERE customer_id IS NULL) AS has_prices,
      EXISTS (SELECT 1 FROM shipments) AS has_shipments`);
  if (!rows[0]!.has_prices) throw new Error('Run "pnpm db:seed" first');
  if (rows[0]!.has_shipments) {
    throw new Error('This database has shipments already. The volume seed needs a fresh one');
  }
}

async function timed(name: string, work: () => Promise<unknown>): Promise<void> {
  const start = performance.now();
  await work();
  console.log(`${((performance.now() - start) / 1000).toFixed(1).padStart(7)} s  ${name}`);
}

async function report(client: Client): Promise<void> {
  const rows: { table: string; rows: number; size: string }[] = [];
  for (const table of COUNTED) {
    const result = await client.query<{ rows: string; size: string }>(
      `SELECT count(*) AS rows, pg_size_pretty(pg_total_relation_size('${table}')) AS size FROM ${table}`,
    );
    rows.push({ table, rows: Number(result.rows[0]!.rows), size: result.rows[0]!.size });
  }
  console.table(rows);
  const { rows: total } = await client.query<{ size: string }>(
    'SELECT pg_size_pretty(pg_database_size(current_database())) AS size',
  );
  console.log(`The whole database has ${total[0]!.size}.`);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});

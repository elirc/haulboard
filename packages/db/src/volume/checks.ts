import { canTransition, type ShipmentStatus } from '@haulboard/contracts';
import type { Client } from 'pg';

/** Each query counts rows that contradict each other. All of them have to be 0. */
const CHECKS: Record<string, string> = {
  'a shipment has the last status of its history': `
    SELECT count(*) FROM shipments s
    LEFT JOIN (
      SELECT DISTINCT ON (shipment_id) shipment_id, to_status, occurred_at
      FROM shipment_status_history ORDER BY shipment_id, id DESC
    ) h ON h.shipment_id = s.id
    WHERE h.to_status IS DISTINCT FROM s.status
      OR h.occurred_at IS DISTINCT FROM s.status_occurred_at`,
  'a history has no gaps': `
    SELECT count(*) FROM (
      SELECT from_status, lag(to_status) OVER (PARTITION BY shipment_id ORDER BY id) AS before
      FROM shipment_status_history
    ) h WHERE from_status IS DISTINCT FROM before`,
  'a leg has the status of its shipment': `
    SELECT count(*) FROM shipments s LEFT JOIN shipment_legs l ON l.shipment_id = s.id
    WHERE s.booked_at IS NOT NULL AND l.status IS DISTINCT FROM s.status`,
  'only a delivered shipment has a delivery date': `
    SELECT count(*) FROM shipments WHERE (status = 'delivered') <> (delivered_at IS NOT NULL)`,
  'no report comes before it happened': `
    SELECT count(*) FROM tracking_events WHERE received_at < occurred_at`,
  'a stop is done when the shipment says so': `
    SELECT count(*) FROM route_stops t JOIN shipment_legs l ON l.id = t.leg_id
    WHERE t.kind = 'delivery' AND (t.status = 'completed') <> (l.status = 'delivered')`,
  'the movements add up to the stock': `
    SELECT count(*) FROM stock_levels l
    FULL JOIN (
      SELECT sku_id, bin_id, sum(on_hand_change) AS on_hand, sum(reserved_change) AS reserved
      FROM stock_movements GROUP BY sku_id, bin_id
    ) m ON m.sku_id = l.sku_id AND m.bin_id = l.bin_id
    WHERE l.on_hand IS DISTINCT FROM m.on_hand OR l.reserved IS DISTINCT FROM m.reserved`,
  'an order holds stock until it leaves': `
    SELECT count(*) FROM orders o
    LEFT JOIN (SELECT order_id, sum(quantity) AS units FROM order_lines GROUP BY order_id) l
      ON l.order_id = o.id
    LEFT JOIN (
      SELECT cause_id, sum(reserved_change) AS units FROM stock_movements
      WHERE cause_type = 'order' GROUP BY cause_id
    ) m ON m.cause_id = o.id::text
    WHERE coalesce(m.units, 0) <> CASE WHEN o.status IN ('new', 'dispatched') THEN 0 ELSE l.units END`,
  'a booked shipment has a price': `
    SELECT count(*) FROM shipments WHERE booked_at IS NOT NULL AND price_cents IS NULL`,
  'a delivered shipment is charged with its price': `
    SELECT count(*) FROM shipments s
    LEFT JOIN (
      SELECT shipment_id, sum(amount_cents) AS cents FROM charges
      WHERE type IN ('base', 'fuel') GROUP BY shipment_id
    ) c ON c.shipment_id = s.id
    WHERE CASE WHEN s.status = 'delivered' THEN s.price_cents END IS DISTINCT FROM c.cents`,
  'the charges add up to the invoice': `
    SELECT count(*) FROM invoices i
    LEFT JOIN (SELECT invoice_id, sum(amount_cents) AS cents FROM charges GROUP BY invoice_id) c
      ON c.invoice_id = i.id
    WHERE i.total_cents IS DISTINCT FROM c.cents`,
  'the invoice numbers have no gaps': `
    SELECT count(*) FROM invoice_counters c
    WHERE c.last_number <> (SELECT count(*) FROM invoices WHERE number LIKE 'INV-' || c.year || '-%')`,
};

/** Throws when the data has something that the application would never do. */
export async function check(client: Client): Promise<void> {
  const wrong: string[] = [];
  for (const [name, sql] of Object.entries(CHECKS)) {
    const { rows } = await client.query<{ count: string }>(sql);
    if (rows[0]!.count !== '0') wrong.push(`${rows[0]!.count} times not true: ${name}`);
  }

  const { rows: steps } = await client.query<{
    from_status: ShipmentStatus;
    to_status: ShipmentStatus;
    source: string;
  }>(`SELECT DISTINCT from_status, to_status, source FROM shipment_status_history
      WHERE from_status IS NOT NULL`);
  for (const { from_status: from, to_status: to, source } of steps) {
    const allowSkips = source === 'driver' || source.startsWith('carrier:');
    if (!canTransition(from, to, { allowSkips })) wrong.push(`${source}: ${from} to ${to}`);
  }

  if (wrong.length > 0) throw new Error(`The data is not consistent.\n${wrong.join('\n')}`);
}

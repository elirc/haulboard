import type { Step } from './plan';
import type { VolumeRun } from './run';

const FIRST_NAMES = `ARRAY['Ada', 'Bruno', 'Carmen', 'Derek', 'Elena', 'Farid', 'Grace', 'Hugo',
  'Iris', 'Jonas', 'Kemi', 'Liam', 'Mara', 'Nils', 'Olga', 'Pablo', 'Quinn', 'Rosa', 'Sami', 'Tara']`;
const LAST_NAMES = `ARRAY['Abbott', 'Barlow', 'Castell', 'Dorsey', 'Ellery', 'Fenwick', 'Garrow',
  'Hale', 'Ivers', 'Jessup', 'Kerr', 'Lowry', 'Marsh', 'Norwood', 'Osei', 'Pryce', 'Rahimi', 'Stroud']`;
const STREETS = `ARRAY['Alder Street', 'Bridge Road', 'Cannery Row', 'Depot Avenue', 'Elm Court',
  'Foundry Lane', 'Garden Street', 'Harbor Road', 'Mill Road', 'Orchard Way', 'Station Street']`;

/** A name that depends on the row, like everything else. */
const person = (n: string, what: string): string =>
  `volume_seed.pick(${FIRST_NAMES}, ${n}, '${what}, first') || ' '
    || volume_seed.pick(${LAST_NAMES}, ${n}, '${what}, last')`;

const addressOf = (place: string, n: string, name: string): string =>
  `${place}.address || jsonb_build_object('name', ${name}, 'line1',
    (1 + floor(400 * volume_seed.rnd(${n}, 'house')))::int || ' '
    || volume_seed.pick(${STREETS}, ${n}, 'street'))`;

const customerRef = (n: string): string =>
  `CASE WHEN volume_seed.rnd(${n}, 'reference') < 0.7 THEN 'PO-' || (10000 + ${n}) END`;

/** Copies the plan into the saved tables. Every constraint stays on, so each row is checked. */
export function fillSteps(run: VolumeRun): Step[] {
  const until = `timestamptz '${run.until}T00:00:00Z'`;
  const start = `(${until} - interval '400 days')`;

  return [
    {
      name: 'customers, warehouses, people',
      sql: `
        INSERT INTO customers (id, code, name, billing_email, payment_terms_days, created_at, updated_at)
        SELECT id, code, name, 'billing@' || lower(code) || '.example', terms, ${start}, ${start}
        FROM volume_seed.customers;

        INSERT INTO warehouses (id, code, name, time_zone, address, created_at, updated_at)
        SELECT volume_seed.id('warehouse', n), code, city, time_zone, address, ${start}, ${start}
        FROM volume_seed.places
        ON CONFLICT (code) DO NOTHING;

        INSERT INTO users (id, email, name, role, customer_id, password_hash, created_at, updated_at)
        SELECT volume_seed.id('customer user', n), 'ops@' || lower(code) || '.example',
          name || ' Operations', 'customer'::user_role, id, '${run.passwordHash}', ${start}, ${start}
        FROM volume_seed.customers
        UNION ALL
        SELECT user_id, 'driver' || lpad(n::text, 4, '0') || '@haulboard.example',
          ${person('n', 'driver')}, 'driver', NULL, '${run.passwordHash}', ${start}, ${start}
        FROM volume_seed.drivers
        UNION ALL
        SELECT volume_seed.id('worker', n), 'warehouse.' || lower(code) || '@haulboard.example',
          ${person('n', 'worker')}, 'warehouse', NULL, '${run.passwordHash}', ${start}, ${start}
        FROM volume_seed.places;

        -- The warehouses of the normal seed keep their address and their own bins.
        CREATE UNLOGGED TABLE volume_seed.sites AS
        SELECT p.n AS place, w.id, w.address, volume_seed.id('worker', p.n) AS worker
        FROM volume_seed.places p JOIN warehouses w USING (code);

        INSERT INTO bins (id, warehouse_id, code, zone, kind, created_at)
        SELECT volume_seed.id('bin ' || b.code, b.place), s.id, b.code, b.zone, b.kind::bin_kind,
          ${start}
        FROM volume_seed.bins b JOIN volume_seed.sites s USING (place)
        ON CONFLICT (warehouse_id, code) DO NOTHING;

        CREATE UNLOGGED TABLE volume_seed.bin_ids AS
        SELECT b.place, b.kind, b.number, saved.id
        FROM volume_seed.bins b
        JOIN volume_seed.sites s USING (place)
        JOIN bins saved ON saved.warehouse_id = s.id AND saved.code = b.code;`,
    },
    {
      // Our own fleet has no tracking events, so half of what they do is in the routes.
      name: 'shipments, legs, parcels, labels',
      sql: `
        INSERT INTO shipments (id, customer_id, status, status_occurred_at, service_level, origin,
          destination, customer_ref, price_cents, fuel_cents, promised_at, booked_at, delivered_at,
          created_at, updated_at)
        SELECT s.id, c.id, o.status, o.at, s.service::service_level,
          CASE WHEN s.is_order THEN site.address ELSE ${addressOf('a', 's.customer', 'c.name')} END,
          ${addressOf('b', 's.n', person('s.n', 'receiver'))},
          ${customerRef('s.n')}, p.base_cents + p.fuel_cents, p.fuel_cents, s.promised_at,
          s.booked_at, o.delivered_at, s.created_at, o.at
        FROM volume_seed.shipments s
        JOIN volume_seed.outcomes o USING (n)
        JOIN volume_seed.customers c ON c.n = s.customer
        JOIN volume_seed.places a ON a.n = s.origin
        JOIN volume_seed.places b ON b.n = s.destination
        JOIN volume_seed.sites site ON site.place = s.origin
        LEFT JOIN volume_seed.prices p USING (n)
        ORDER BY s.n;

        INSERT INTO shipment_legs (id, shipment_id, sequence, carrier_id, carrier_service,
          tracking_number, status, status_occurred_at, origin, destination, started_at, created_at,
          updated_at)
        SELECT s.leg_id, s.id, 1, s.carrier,
          CASE s.carrier || ' ' || s.service
            WHEN 'pronghorn standard' THEN 'GROUND' WHEN 'pronghorn express' THEN 'EXPRESS'
            WHEN 'kestrel same_day' THEN 'SAMEDAY' WHEN 'kestrel express' THEN 'NEXTDAY'
            WHEN 'tidewater economy' THEN 'LTL-STD' WHEN 'tidewater standard' THEN 'LTL-PRI' END,
          CASE WHEN s.carrier <> 'own_fleet' THEN 'VS' || lpad(s.n::text, 10, '0') END,
          o.status, o.leg_at, saved.origin, saved.destination, began.at, s.booked_at, o.leg_at
        FROM volume_seed.shipments s
        JOIN shipments saved USING (id)
        JOIN volume_seed.outcomes o USING (n)
        LEFT JOIN (
          SELECT n, min(at) AS at FROM volume_seed.reports WHERE status IS NOT NULL GROUP BY n
          UNION ALL SELECT n, picked_up_at FROM volume_seed.stops WHERE picked_up_at < ${until}
        ) began USING (n)
        WHERE s.booked_at IS NOT NULL
        ORDER BY s.n;

        INSERT INTO parcels (id, shipment_id, weight_grams, length_mm, width_mm, height_mm, description)
        SELECT volume_seed.id('parcel', p.n * 10 + p.number), s.id, p.grams, p.length_mm, p.width_mm,
          p.height_mm, o.reference || ', 1 of 1'
        FROM volume_seed.parcels p
        JOIN volume_seed.shipments s USING (n)
        LEFT JOIN volume_seed.orders o ON o.shipment = p.n
        ORDER BY p.n, p.number;

        INSERT INTO carrier_labels (leg_id, status, content_type, content, created_at, updated_at)
        SELECT leg_id, CASE WHEN cancelled_at IS NULL THEN 'ready' ELSE 'voided' END::label_status,
          CASE WHEN cancelled_at IS NULL THEN 'text/plain' END,
          CASE WHEN cancelled_at IS NULL THEN convert_to('Sample label for VS'
            || lpad(n::text, 10, '0'), 'UTF8') END,
          booked_at, coalesce(cancelled_at, booked_at)
        FROM volume_seed.shipments
        WHERE booked_at IS NOT NULL AND carrier <> 'own_fleet'
        ORDER BY n;`,
    },
    {
      name: 'status history',
      sql: `
        INSERT INTO shipment_status_history
          (shipment_id, from_status, to_status, source, reason, occurred_at, recorded_at)
        SELECT s.id, c.from_status, c.to_status, c.source, c.reason, c.at, c.recorded_at
        FROM volume_seed.changes c JOIN volume_seed.shipments s USING (n)
        ORDER BY c.recorded_at, c.n, c.seq;`,
    },
    {
      // The words are the ones of the adapters.
      name: 'tracking events',
      sql: `
        INSERT INTO tracking_events (shipment_id, leg_id, carrier_id, event_key, code, status,
          description, city, region, occurred_at, received_at)
        SELECT s.id, r.leg_id, r.carrier, 'v' || r.n || '-' || r.k, w.code, r.status, w.description,
          p.city, p.region, r.at, r.received_at
        FROM volume_seed.reports r
        JOIN volume_seed.shipments s USING (n)
        JOIN volume_seed.places p ON p.n = r.place
        JOIN (VALUES
          ('pronghorn', 'label', 0, 'LABEL_CREATED', 'The label was created'),
          ('pronghorn', 'picked_up', 0, 'COLLECTED', 'Pronghorn collected the parcel'),
          ('pronghorn', 'in_transit', 0, 'IN_TRANSIT', 'The parcel left a depot'),
          ('pronghorn', 'out_for_delivery', 0, 'OUT_FOR_DELIVERY', 'A driver took the parcel out'),
          ('pronghorn', 'delivered', 0, 'DELIVERED', 'The parcel was delivered'),
          ('pronghorn', 'attempt', 0, 'ATTEMPT_FAILED', 'Nobody could receive the parcel'),
          ('pronghorn', 'problem', 0, 'DAMAGED', 'The parcel was damaged on the way'),
          ('pronghorn', 'lost', 0, 'LOST', 'Pronghorn lost the parcel'),
          ('kestrel', 'label', 0, 'REG', 'The parcel was registered'),
          ('kestrel', 'picked_up', 0, 'COL', 'Kestrel collected the parcel'),
          ('kestrel', 'in_transit', 0, 'HUB', 'The parcel is at a depot'),
          ('kestrel', 'out_for_delivery', 0, 'OFD', 'A courier took the parcel out'),
          ('kestrel', 'delivered', 0, 'DLV', 'The parcel was delivered'),
          ('kestrel', 'attempt', 0, 'NDL', 'Nobody could receive the parcel'),
          ('kestrel', 'problem', 0, 'DMG', 'The parcel was damaged on the way'),
          ('kestrel', 'lost', 0, 'RTS', 'The parcel is going back to the sender'),
          ('tidewater', 'label', 0, 'BK', 'The transport was booked'),
          ('tidewater', 'picked_up', 0, 'AF', 'Tidewater picked up the goods'),
          ('tidewater', 'in_transit', 0, 'X1', 'The goods arrived at a terminal'),
          ('tidewater', 'in_transit', 1, 'X4', 'The goods left a terminal'),
          ('tidewater', 'out_for_delivery', 0, 'OD', 'A driver took the goods out'),
          ('tidewater', 'delivered', 0, 'D1', 'The goods were delivered'),
          ('tidewater', 'attempt', 0, 'CA', 'The delivery appointment was missed'),
          ('tidewater', 'problem', 0, 'A7', 'The goods were damaged on the way'),
          ('tidewater', 'lost', 0, 'A7', 'The goods were damaged on the way')
        ) AS w(carrier, what, variant, code, description) ON w.carrier = r.carrier AND w.what = r.what
          AND w.variant = CASE WHEN r.carrier = 'tidewater' AND r.what = 'in_transit'
            THEN r.k % 2 ELSE 0 END
        ORDER BY r.received_at, r.n, r.k;`,
    },
    {
      name: 'drivers and routes',
      sql: `
        INSERT INTO drivers (id, user_id, phone, created_at, updated_at)
        SELECT id, user_id, '+1 312 555 01' || lpad((n % 100)::text, 2, '0'), ${start}, ${start}
        FROM volume_seed.drivers;

        INSERT INTO vehicles (id, code, license_plate, created_at, updated_at)
        SELECT id, 'VS-' || lpad(n::text, 4, '0'), 'VS ' || lpad(n::text, 4, '0'), ${start}, ${start}
        FROM volume_seed.vehicles;

        CREATE UNLOGGED TABLE volume_seed.routes AS
        SELECT route_key, place, day, route, start_at, max(delivered_at) AS end_at,
          CASE WHEN start_at >= ${until} THEN 'draft' WHEN max(delivered_at) < ${until}
            THEN 'finished' ELSE 'started' END::route_status AS status
        FROM volume_seed.stops GROUP BY route_key, place, day, route, start_at;

        -- When there are not enough drivers or vehicles, this fails, and nothing is saved.
        INSERT INTO driver_assignments (id, driver_id, vehicle_id, day, created_at)
        SELECT volume_seed.id('assignment', r.route_key), d.id, v.id, r.day,
          least(r.start_at - interval '14 hours', ${until})
        FROM volume_seed.routes r
        LEFT JOIN volume_seed.drivers d ON d.place = r.place AND d.place_in_line = r.route
        LEFT JOIN volume_seed.vehicles v ON v.place = r.place AND v.place_in_line = r.route
        ORDER BY r.start_at, r.route_key;

        INSERT INTO routes (id, day, warehouse_id, name, status, assignment_id, started_at,
          finished_at, created_at, updated_at)
        SELECT volume_seed.id('route', r.route_key), r.day, s.id, 'Round ' || (r.route + 1), r.status,
          volume_seed.id('assignment', r.route_key),
          CASE WHEN r.status <> 'draft' THEN r.start_at END,
          CASE WHEN r.status = 'finished' THEN r.end_at END,
          least(r.start_at - interval '14 hours', ${until}), least(r.end_at, ${until})
        FROM volume_seed.routes r JOIN volume_seed.sites s USING (place)
        ORDER BY r.start_at, r.route_key;

        INSERT INTO route_stops (id, route_id, leg_id, kind, position, status, arrived_at, finished_at,
          created_at)
        SELECT volume_seed.id(stop.kind, t.n), volume_seed.id('route', t.route_key), t.leg_id,
          stop.kind::stop_kind, stop.position,
          CASE WHEN stop.at < ${until} THEN 'completed' ELSE 'planned' END::stop_status,
          CASE WHEN stop.at < ${until} THEN stop.at - interval '4 minutes' END,
          CASE WHEN stop.at < ${until} THEN stop.at END,
          least(t.start_at - interval '14 hours', ${until})
        FROM volume_seed.stops t
        CROSS JOIN LATERAL (VALUES
          ('pickup', t.spot, t.picked_up_at), ('delivery', t.legs + t.spot, t.delivered_at)
        ) AS stop(kind, position, at)
        ORDER BY t.start_at, t.route_key, stop.position;

        -- Without a photo or a signature, because the files would have to exist.
        INSERT INTO proofs_of_delivery (id, stop_id, recipient_name, created_at)
        SELECT volume_seed.id('proof', n), volume_seed.id('delivery', n), ${person('n', 'receiver')},
          delivered_at
        FROM volume_seed.stops WHERE delivered_at < ${until}
        ORDER BY delivered_at, n;`,
    },
    {
      name: 'stock',
      sql: `
        INSERT INTO skus (id, customer_id, code, name, created_at, updated_at)
        SELECT s.id, c.id, 'ITEM-' || lpad((s.number + 1)::text, 3, '0'),
          volume_seed.pick(ARRAY['Blue', 'Folding', 'Large', 'Light', 'Oak', 'Round', 'Small', 'Steel',
            'Striped', 'Travel'], s.n, 'item') || ' '
          || volume_seed.pick(ARRAY['basket', 'blanket', 'bowl', 'chair', 'hook', 'jar', 'lamp', 'mug',
            'notebook', 'shelf', 'towel', 'tray'], s.n, 'item name'), ${start}, ${start}
        FROM volume_seed.skus s JOIN volume_seed.customers c ON c.n = s.customer;

        INSERT INTO inbound_receipts (id, customer_id, warehouse_id, status, customer_ref, expected_on,
          dock_bin_id, arrived_at, completed_at, created_at, updated_at)
        SELECT volume_seed.id('receipt', r.n), c.id, s.id, 'completed', ${customerRef('r.n')},
          r.completed_at::date, dock.id, r.completed_at - interval '4 hours', r.completed_at,
          r.completed_at - interval '5 days', r.completed_at
        FROM volume_seed.receipts r
        JOIN volume_seed.customers c ON c.n = r.customer
        JOIN volume_seed.sites s USING (place)
        JOIN volume_seed.bin_ids dock ON dock.place = r.place AND dock.kind = 'dock' AND dock.number = 1
        ORDER BY r.completed_at, r.n;

        INSERT INTO inbound_receipt_lines
          (receipt_id, sku_id, customer_id, expected_quantity, counted_quantity, counted_by_id)
        SELECT volume_seed.id('receipt', l.n), l.sku_id, c.id, l.quantity, l.quantity, s.worker
        FROM volume_seed.receipt_lines l
        JOIN volume_seed.receipts r USING (n)
        JOIN volume_seed.customers c ON c.n = r.customer
        JOIN volume_seed.sites s USING (place);

        CREATE UNLOGGED TABLE volume_seed.movements AS
        WITH received AS (
          SELECT l.sku_id, r.customer, r.place, l.bin, l.quantity, r.completed_at,
            volume_seed.id('receipt', l.n) AS receipt_id
          FROM volume_seed.receipt_lines l JOIN volume_seed.receipts r USING (n)
        ), ordered AS (
          SELECT l.sku_id, l.customer, l.place, l.bin, l.quantity, o.id AS order_id, o.allocated_at,
            o.picked_at, o.dispatched_at
          FROM volume_seed.order_lines l JOIN volume_seed.orders o USING (key)
        )
        SELECT 'receive' AS kind, sku_id, customer, place, 'dock' AS bin_kind, 1 AS bin,
          quantity AS on_hand, 0 AS reserved, 'receipt' AS cause_type, receipt_id AS cause_id,
          completed_at AS at FROM received
        UNION ALL SELECT 'move', sku_id, customer, place, 'dock', 1, -quantity, 0, NULL, NULL,
          completed_at + interval '30 minutes' FROM received
        UNION ALL SELECT 'move', sku_id, customer, place, 'storage', bin, quantity, 0, NULL, NULL,
          completed_at + interval '30 minutes' FROM received
        UNION ALL SELECT 'reserve', sku_id, customer, place, 'storage', bin, 0, quantity, 'order',
          order_id, allocated_at FROM ordered WHERE allocated_at IS NOT NULL
        UNION ALL SELECT 'move', sku_id, customer, place, 'storage', bin, -quantity, -quantity, 'order',
          order_id, picked_at FROM ordered WHERE picked_at IS NOT NULL
        UNION ALL SELECT 'move', sku_id, customer, place, 'packing', 1, quantity, quantity, 'order',
          order_id, picked_at FROM ordered WHERE picked_at IS NOT NULL
        UNION ALL SELECT 'ship', sku_id, customer, place, 'packing', 1, -quantity, -quantity, 'order',
          order_id, dispatched_at FROM ordered WHERE dispatched_at IS NOT NULL;

        INSERT INTO stock_levels (id, sku_id, bin_id, customer_id, on_hand, reserved, updated_at)
        SELECT volume_seed.id('level ' || m.bin_kind || m.sku_id::text, m.bin), m.sku_id, b.id, c.id,
          sum(m.on_hand), sum(m.reserved), max(m.at)
        FROM volume_seed.movements m
        JOIN volume_seed.bin_ids b ON b.place = m.place AND b.kind = m.bin_kind AND b.number = m.bin
        JOIN volume_seed.customers c ON c.n = m.customer
        GROUP BY m.sku_id, m.bin_kind, m.bin, b.id, c.id;

        INSERT INTO stock_movements (kind, sku_id, bin_id, customer_id, on_hand_change, reserved_change,
          cause_type, cause_id, actor_type, actor_id, created_at)
        SELECT m.kind::stock_movement_kind, m.sku_id, b.id, c.id, m.on_hand, m.reserved, m.cause_type,
          m.cause_id::text, 'user', s.worker::text, m.at
        FROM volume_seed.movements m
        JOIN volume_seed.bin_ids b ON b.place = m.place AND b.kind = m.bin_kind AND b.number = m.bin
        JOIN volume_seed.customers c ON c.n = m.customer
        JOIN volume_seed.sites s ON s.place = m.place
        ORDER BY m.at, m.cause_id, m.sku_id, m.on_hand;`,
    },
    {
      name: 'orders',
      sql: `
        INSERT INTO orders (id, reference, customer_id, warehouse_id, status, customer_ref, ship_to,
          service_level, allocated_at, picked_at, packed_at, dispatched_at, created_at, updated_at)
        SELECT o.id, o.reference, c.id, s.id, o.status::order_status, ${customerRef('o.key')},
          coalesce(saved.destination, ${addressOf('p', 'o.key', person('o.key', 'receiver'))}),
          o.service::service_level, o.allocated_at, o.picked_at, o.packed_at, o.dispatched_at,
          o.created_at, greatest(o.created_at, o.allocated_at, o.packed_at, o.dispatched_at)
        FROM volume_seed.orders o
        JOIN volume_seed.customers c ON c.n = o.customer
        JOIN volume_seed.sites s USING (place)
        JOIN volume_seed.places p ON p.n = o.destination
        LEFT JOIN volume_seed.shipments planned ON planned.n = o.shipment
        LEFT JOIN shipments saved ON saved.id = planned.id
        ORDER BY o.created_at, o.key;

        INSERT INTO order_lines (order_id, sku_id, customer_id, quantity)
        SELECT o.id, l.sku_id, c.id, l.quantity
        FROM volume_seed.order_lines l
        JOIN volume_seed.orders o USING (key)
        JOIN volume_seed.customers c ON c.n = l.customer
        ORDER BY o.created_at, l.line_key;

        INSERT INTO pick_tasks (id, order_id, sku_id, bin_id, customer_id, quantity, status, picker_id,
          claimed_at, done_at, picked_quantity, packing_bin_id, created_at)
        SELECT volume_seed.id('pick', l.line_key), o.id, l.sku_id, b.id, c.id, l.quantity,
          CASE WHEN o.picked_at IS NULL THEN 'open' ELSE 'done' END::pick_status,
          CASE WHEN o.picked_at IS NOT NULL THEN s.worker END, o.picked_at - interval '9 minutes',
          o.picked_at, CASE WHEN o.picked_at IS NOT NULL THEN l.quantity END,
          CASE WHEN o.picked_at IS NOT NULL THEN pack.id END, o.allocated_at
        FROM volume_seed.order_lines l
        JOIN volume_seed.orders o USING (key)
        JOIN volume_seed.customers c ON c.n = l.customer
        JOIN volume_seed.sites s ON s.place = l.place
        JOIN volume_seed.bin_ids b ON b.place = l.place AND b.kind = 'storage' AND b.number = l.bin
        JOIN volume_seed.bin_ids pack
          ON pack.place = l.place AND pack.kind = 'packing' AND pack.number = 1
        WHERE o.allocated_at IS NOT NULL
        ORDER BY o.allocated_at, l.line_key;

        INSERT INTO packages (id, order_id, customer_id, shipment_id, number, weight_grams, length_mm,
          width_mm, height_mm, created_at)
        SELECT volume_seed.id('package', o.key), o.id, c.id, s.id, 1, p.grams, p.length_mm, p.width_mm,
          p.height_mm, o.packed_at
        FROM volume_seed.orders o
        JOIN volume_seed.shipments s ON s.n = o.shipment
        JOIN volume_seed.parcels p ON p.n = o.shipment
        JOIN volume_seed.customers c ON c.n = o.customer
        ORDER BY o.packed_at, o.key;

        INSERT INTO package_lines (package_id, sku_id, customer_id, quantity)
        SELECT volume_seed.id('package', o.key), l.sku_id, c.id, l.quantity
        FROM volume_seed.order_lines l
        JOIN volume_seed.orders o USING (key)
        JOIN volume_seed.customers c ON c.n = l.customer
        WHERE o.shipment IS NOT NULL
        ORDER BY o.packed_at, l.line_key;`,
    },
    {
      // Invoices for every month that is over, a day later, like the monthly run does it.
      name: 'charges, invoices, payments',
      sql: `
        CREATE UNLOGGED TABLE volume_seed.charges AS
        SELECT *, date_trunc('month', incurred_at) + interval '1 month' AS month_end
        FROM (
          SELECT volume_seed.id('base', s.n) AS id, s.customer, s.id AS shipment_id, 'base' AS type,
            'Transport, ' || replace(s.service, '_', ' ') AS description, p.base_cents AS amount_cents,
            o.delivered_at AS incurred_at
          FROM volume_seed.shipments s JOIN volume_seed.outcomes o USING (n)
          JOIN volume_seed.prices p USING (n) WHERE o.delivered_at IS NOT NULL
          UNION ALL
          SELECT volume_seed.id('fuel', s.n), s.customer, s.id, 'fuel', 'Fuel surcharge', p.fuel_cents,
            o.delivered_at
          FROM volume_seed.shipments s JOIN volume_seed.outcomes o USING (n)
          JOIN volume_seed.prices p USING (n) WHERE o.delivered_at IS NOT NULL AND p.fuel_cents > 0
          UNION ALL
          SELECT volume_seed.id('cancellation', n), customer, id, 'cancellation',
            'Cancelled after the label was bought', ${run.cancellationFeeCents}, cancelled_at
          FROM volume_seed.shipments
          WHERE cancelled_at IS NOT NULL AND booked_at IS NOT NULL AND carrier <> 'own_fleet'
            AND volume_seed.rnd(n, 'cancelled by') < 0.7
          UNION ALL
          SELECT volume_seed.id('storage ' || month_end::date, c.n), c.n, NULL, 'storage',
            'Storage, ' || to_char(month_end - interval '1 day', 'FMMonth YYYY'),
            2000 + 45 * k.skus, month_end - interval '1 second'
          FROM (SELECT customer AS n, count(*)::int AS skus FROM volume_seed.skus GROUP BY customer) k
          JOIN volume_seed.customers c USING (n)
          CROSS JOIN generate_series(date_trunc('month', ${until} - interval '334 days'),
            date_trunc('month', ${until} - interval '1 day'), interval '1 month') AS month_end
        ) c;

        CREATE UNLOGGED TABLE volume_seed.invoices AS
        SELECT *, volume_seed.id('invoice ' || month_end::date, customer) AS id,
          volume_seed.rnd(customer * 1000 + extract(epoch FROM month_end)::bigint / 86400, 'pays')
            < CASE WHEN due_date < ${until}::date THEN 0.95 ELSE 0.35 END AS is_paid
        FROM (
          SELECT c.customer, c.month_end, sum(c.amount_cents)::int AS total_cents,
            c.month_end + interval '1 day' + interval '1 second' * c.customer AS issued_at,
            (c.month_end + interval '1 day')::date + max(a.terms) AS due_date
          FROM volume_seed.charges c JOIN volume_seed.customers a ON a.n = c.customer
          WHERE c.month_end <= date_trunc('month', ${until} - interval '2 days')
          GROUP BY c.customer, c.month_end
        ) i;

        INSERT INTO invoices (id, number, customer_id, billing_name, billing_email, currency,
          total_cents, paid_cents, status, period_end, issued_at, due_date, paid_at)
        SELECT i.id, 'INV-' || i.year || '-' || lpad((coalesce(counter.last_number, 0)
            + row_number() OVER (PARTITION BY i.year ORDER BY i.issued_at, i.customer))::text, 6, '0'),
          c.id, c.name, 'billing@' || lower(c.code) || '.example', 'USD', i.total_cents,
          CASE WHEN i.is_paid THEN i.total_cents ELSE 0 END,
          CASE WHEN i.is_paid THEN 'paid' WHEN i.due_date < ${until}::date THEN 'overdue'
            ELSE 'issued' END::invoice_status,
          i.month_end, i.issued_at, i.due_date, CASE WHEN i.is_paid THEN i.pays_at END
        FROM (SELECT *, extract(year FROM issued_at)::int AS year,
            date_trunc('second', issued_at + (least(due_date::timestamptz, ${until}) - issued_at)
              * (0.1 + 0.85 * volume_seed.rnd(customer, 'pays when'))) AS pays_at
          FROM volume_seed.invoices) i
        JOIN volume_seed.customers c ON c.n = i.customer
        LEFT JOIN invoice_counters counter ON counter.year = i.year;

        INSERT INTO invoice_counters (year, last_number)
        SELECT extract(year FROM issued_at)::int, count(*) FROM volume_seed.invoices GROUP BY 1
        ON CONFLICT (year) DO UPDATE
          SET last_number = invoice_counters.last_number + excluded.last_number;

        INSERT INTO payments (id, invoice_id, amount_cents, status, idempotency_key, provider_id,
          attempts, asked_at, created_at, completed_at)
        SELECT volume_seed.id('payment', n), id, total_cents, 'succeeded',
          volume_seed.id('payment key', n)::text, 'pay_' || number, 1, paid_at - interval '2 seconds',
          paid_at - interval '5 seconds', paid_at
        FROM (SELECT saved.*, row_number() OVER (ORDER BY saved.number) AS n
          FROM invoices saved JOIN volume_seed.invoices i USING (id)
          WHERE saved.status = 'paid') paid;

        INSERT INTO charges (id, customer_id, shipment_id, type, description, amount_cents, currency,
          incurred_at, invoice_id, created_at)
        SELECT ch.id, c.id, ch.shipment_id, ch.type::charge_type, ch.description, ch.amount_cents, 'USD',
          ch.incurred_at, i.id, ch.incurred_at + interval '3 seconds'
        FROM volume_seed.charges ch
        JOIN volume_seed.customers c ON c.n = ch.customer
        LEFT JOIN volume_seed.invoices i ON i.customer = ch.customer AND i.month_end = ch.month_end
        ORDER BY ch.incurred_at, ch.id;`,
    },
  ];
}

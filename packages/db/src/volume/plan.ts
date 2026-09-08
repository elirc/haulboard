import type { VolumeRun } from './run';
import { PLACES } from './places';

export interface Step {
  name: string;
  sql: string;
}

const LEGS_PER_ROUTE = 10;

/**
 * Decides what happens to every shipment, in tables of the schema `volume_seed`. The steps in
 * `fill.ts` copy that into the real tables.
 *
 * No step uses `random()`. `rnd(n, 'what')` depends only on the seed, the number of the row and
 * what it is for. So the same seed gives the same data, whatever plan PostgreSQL chooses.
 */
export function planSteps(run: VolumeRun): Step[] {
  const { seed, customers, warehouses, drivers, shipments } = run;
  const until = `timestamptz '${run.until}T00:00:00Z'`;
  const places = JSON.stringify(PLACES.slice(0, warehouses)).replaceAll("'", "''");

  return [
    {
      name: 'helpers',
      sql: `
        SET LOCAL timezone = 'UTC';
        SET LOCAL work_mem = '128MB';
        CREATE SCHEMA volume_seed;

        CREATE FUNCTION volume_seed.rnd(n bigint, what text) RETURNS double precision
          LANGUAGE sql IMMUTABLE PARALLEL SAFE
          RETURN (hashint8extended(n, hashtextextended(what, ${seed})) & 1099511627775)
            / 1099511627776::double precision;

        CREATE FUNCTION volume_seed.normal(n bigint, what text) RETURNS double precision
          LANGUAGE sql IMMUTABLE PARALLEL SAFE
          RETURN sqrt(-2 * ln(1 - volume_seed.rnd(n, what)))
            * cos(2 * pi() * volume_seed.rnd(n, what || ', angle'));

        -- A version 4 UUID, because the API refuses anything else.
        CREATE FUNCTION volume_seed.id(what text, n bigint) RETURNS uuid
          LANGUAGE sql IMMUTABLE PARALLEL SAFE
          RETURN overlay(overlay(md5('${seed}/' || what || '/' || n::text)
            PLACING '4' FROM 13) PLACING '8' FROM 17)::uuid;

        CREATE FUNCTION volume_seed.pick(words text[], n bigint, what text) RETURNS text
          LANGUAGE sql IMMUTABLE PARALLEL SAFE
          RETURN words[1 + floor(volume_seed.rnd(n, what) * cardinality(words))::int];`,
    },
    {
      name: 'places',
      sql: `
        CREATE UNLOGGED TABLE volume_seed.places AS
        SELECT p.n::int, p.code || '1' AS code, p.city, p.region, p."postalCode" AS postal_code,
          p."timeZone" AS time_zone, p.lat, p.lon, p.size,
          jsonb_build_object('name', 'Haulboard ' || p.city, 'line1', (100 + 7 * p.n) || ' Dock Road',
            'city', p.city, 'region', p.region, 'postalCode', p."postalCode", 'country', 'US')
            AS address
        FROM ROWS FROM (jsonb_to_recordset('${places}'::jsonb) AS (code text, city text, region text,
          "postalCode" text, "timeZone" text, lat float8, lon float8, size float8))
          WITH ORDINALITY AS p(code, city, region, "postalCode", "timeZone", lat, lon, size, n)`,
    },
    {
      // Most parcels stay near. A slot is a thousandth of what a place sends.
      name: 'lanes',
      sql: `
        CREATE UNLOGGED TABLE volume_seed.lanes AS
        SELECT o.n AS origin, d.n AS destination, m.miles,
          CASE WHEN o.n = d.n THEN 1 ELSE least(8, 2 + floor(m.miles / 350)::int) END AS zone,
          sum(w.weight) OVER (PARTITION BY o.n ORDER BY d.n)
            / sum(w.weight) OVER (PARTITION BY o.n) AS up_to
        FROM volume_seed.places o
        CROSS JOIN volume_seed.places d
        CROSS JOIN LATERAL (SELECT 3959 * acos(least(1,
          sin(radians(o.lat)) * sin(radians(d.lat))
          + cos(radians(o.lat)) * cos(radians(d.lat)) * cos(radians(d.lon - o.lon)))) AS miles) m
        CROSS JOIN LATERAL (SELECT d.size
          * CASE WHEN o.n = d.n THEN 2.5 ELSE 0.15 + exp(-m.miles / 500) END AS weight) w;

        CREATE UNLOGGED TABLE volume_seed.lane_slots AS
        SELECT l.origin, slot, l.destination, l.miles, l.zone
        FROM (
          SELECT *, lag(up_to, 1, 0::float8) OVER (PARTITION BY origin ORDER BY destination) AS low
          FROM volume_seed.lanes
        ) l
        CROSS JOIN LATERAL generate_series(ceil(l.low * 1000)::int, ceil(l.up_to * 1000)::int - 1)
          AS slot;
        ALTER TABLE volume_seed.lane_slots ADD PRIMARY KEY (origin, slot);
        ANALYZE volume_seed.lane_slots;`,
    },
    {
      // Number 1 is the biggest and has about an eighth of all shipments.
      name: 'customers',
      sql: `
        CREATE UNLOGGED TABLE volume_seed.customers AS
        SELECT n, volume_seed.id('customer', n) AS id, 'V' || lpad(n::text, 4, '0') AS code,
          (ARRAY['Alderbrook', 'Brindle', 'Copperleaf', 'Dunmore', 'Elmstead', 'Foxglove', 'Gannet',
            'Hollowell', 'Inkwell', 'Juniper Row', 'Kingsley', 'Larkspur', 'Mossbank', 'Northfold',
            'Oxbow', 'Pennywise', 'Quarry Lane', 'Ravenscroft', 'Saltmarsh', 'Thistledown'])
            [1 + n % 20] || ' ' ||
          (ARRAY['Supply', 'Goods', 'Trading', 'Home', 'Outfitters', 'Paper', 'Tools', 'Foods',
            'Textiles', 'Garden'])[1 + (n + n / 20) % 10] AS name,
          1 + floor(volume_seed.rnd(n, 'home') * ${warehouses})::int AS home,
          -- Keeps goods with us, in the warehouse at home.
          n <= 3 OR volume_seed.rnd(n, 'stock') < 0.4 AS has_stock,
          (ARRAY[15, 30, 30, 45])[1 + floor(volume_seed.rnd(n, 'terms') * 4)::int] AS terms,
          sum(weight) OVER (ORDER BY n) / sum(weight) OVER () AS up_to
        FROM generate_series(1, ${customers}) AS n
        CROSS JOIN LATERAL (SELECT power(n::float8, -0.9::float8) AS weight) w;
        ALTER TABLE volume_seed.customers ADD PRIMARY KEY (n);

        CREATE UNLOGGED TABLE volume_seed.customer_slots AS
        SELECT slot, c.n AS customer
        FROM (SELECT *, lag(up_to, 1, 0::float8) OVER (ORDER BY n) AS low
          FROM volume_seed.customers) c
        CROSS JOIN LATERAL generate_series(ceil(c.low * 10000)::int, ceil(c.up_to * 10000)::int - 1)
          AS slot;
        ALTER TABLE volume_seed.customer_slots ADD PRIMARY KEY (slot);
        ANALYZE volume_seed.customers, volume_seed.customer_slots;`,
    },
    {
      name: 'staff',
      sql: `
        CREATE UNLOGGED TABLE volume_seed.drivers AS
        SELECT n, volume_seed.id('driver', n) AS id, volume_seed.id('driver user', n) AS user_id,
          1 + (n - 1) % ${warehouses} AS place, (n - 1) / ${warehouses} AS place_in_line
        FROM generate_series(1, ${drivers}) AS n;
        ALTER TABLE volume_seed.drivers ADD PRIMARY KEY (place, place_in_line);

        -- One vehicle for two drivers. No more than half of them work on one day.
        CREATE UNLOGGED TABLE volume_seed.vehicles AS
        SELECT n, volume_seed.id('vehicle', n) AS id, 1 + (n - 1) % ${warehouses} AS place,
          (n - 1) / ${warehouses} AS place_in_line
        FROM generate_series(1, ${Math.ceil(drivers / 2)}) AS n;
        ALTER TABLE volume_seed.vehicles ADD PRIMARY KEY (place, place_in_line);

        CREATE UNLOGGED TABLE volume_seed.bins AS
        SELECT p.n AS place, b.code, b.zone, b.kind, b.number
        FROM volume_seed.places p
        CROSS JOIN (
          SELECT 'DOCK-' || i AS code, 'DOCK' AS zone, 'dock' AS kind, i AS number
          FROM generate_series(1, 2) i
          UNION ALL SELECT 'PACK-' || i, 'PACK', 'packing', i FROM generate_series(1, 2) i
          UNION ALL SELECT chr(67 + i / 15) || '-' || lpad((1 + i % 15)::text, 2, '0'),
            chr(67 + i / 15), 'storage', 1 + i FROM generate_series(0, 59) i
        ) b;`,
    },
    {
      // Growth over the year, quiet weekends, a peak before the holidays.
      name: 'shipments',
      sql: `
        CREATE UNLOGGED TABLE volume_seed.shipments AS
        WITH days AS (
          SELECT day, sum(weight) OVER (ORDER BY day) / sum(weight) OVER () AS up_to
          FROM (
            SELECT day,
              (0.7 + 0.3 * extract(epoch FROM day - (${until} - interval '365 days')) / 31536000)
              * (ARRAY[1.15, 1.1, 1.05, 1.05, 1, 0.35, 0.2])[extract(isodow FROM day)::int]
              * CASE WHEN to_char(day, 'MMDD') BETWEEN '1115' AND '1222' THEN 1.6
                  WHEN extract(month FROM day) = 1 THEN 0.85
                  WHEN extract(month FROM day) IN (7, 8) THEN 0.92
                  ELSE 1 END AS weight
            FROM generate_series(${until} - interval '365 days', ${until} - interval '1 day',
              interval '1 day') AS day
          ) d
        ), moments AS (
          SELECT k, date_trunc('milliseconds', day + interval '1 hour'
            * (13 + 5 * (volume_seed.rnd(k, 'hour') + volume_seed.rnd(k, 'hour, too')))) AS created_at
          FROM (SELECT *, lag(up_to, 1, 0::numeric) OVER (ORDER BY day) AS low FROM days) d
          CROSS JOIN LATERAL generate_series(ceil(d.low * ${shipments})::int + 1,
            ceil(d.up_to * ${shipments})::int) AS k
        ), numbered AS (
          -- The number goes with the time, so that rows lie in the tables as if the year had passed.
          SELECT row_number() OVER (ORDER BY created_at, k) AS n, created_at FROM moments
        ), placed AS (
          SELECT m.n, m.created_at, c.n AS customer, c.has_stock,
            CASE WHEN volume_seed.rnd(m.n, 'from home') < 0.7 THEN c.home
              ELSE 1 + floor(volume_seed.rnd(m.n, 'origin') * ${warehouses})::int END AS origin,
            c.home
          FROM numbered m
          JOIN volume_seed.customer_slots s
            ON s.slot = floor(volume_seed.rnd(m.n, 'customer') * 10000)::int
          JOIN volume_seed.customers c ON c.n = s.customer
        ), served AS (
          SELECT p.*, l.destination, l.miles, l.zone,
            p.has_stock AND p.origin = p.home AND volume_seed.rnd(p.n, 'order') < 0.45 AS is_order,
            CASE
              WHEN l.zone = 1 AND volume_seed.rnd(p.n, 'service') < 0.25 THEN 'same_day'
              WHEN volume_seed.rnd(p.n, 'service') < 0.3 THEN 'economy'
              WHEN volume_seed.rnd(p.n, 'service') < 0.85 THEN 'standard'
              ELSE 'express'
            END AS service
          FROM placed p
          JOIN volume_seed.lane_slots l ON l.origin = p.origin
            AND l.slot = floor(volume_seed.rnd(p.n, 'destination') * 1000)::int
        ), carried AS (
          SELECT s.*, CASE
              WHEN s.zone = 1 AND volume_seed.rnd(s.n, 'carrier') < 0.55 THEN 'own_fleet'
              WHEN s.service = 'same_day' THEN 'kestrel'
              WHEN s.service = 'economy' THEN 'tidewater'
              WHEN s.service = 'standard' AND volume_seed.rnd(s.n, 'carrier') < 0.85 THEN 'pronghorn'
              WHEN s.service = 'standard' THEN 'tidewater'
              WHEN volume_seed.rnd(s.n, 'carrier') < 0.8 THEN 'pronghorn'
              ELSE 'kestrel'
            END AS carrier
          FROM served s
        ), fated AS (
          SELECT c.*, CASE
              WHEN volume_seed.rnd(c.n, 'fate') < 0.025 THEN 'cancelled'
              WHEN volume_seed.rnd(c.n, 'fate') < 0.03 THEN 'forgotten'
              WHEN c.carrier = 'own_fleet' THEN 'smooth'
              WHEN volume_seed.rnd(c.n, 'fate') < 0.034 THEN 'lost'
              WHEN volume_seed.rnd(c.n, 'fate') < 0.07 THEN 'problem'
              WHEN volume_seed.rnd(c.n, 'fate') < 0.11 THEN 'attempt'
              ELSE 'smooth'
            END AS fate,
            CASE c.carrier || ' ' || c.service
              WHEN 'pronghorn standard' THEN 20 + c.miles / 24
              WHEN 'pronghorn express' THEN 14 + c.miles / 110
              WHEN 'kestrel same_day' THEN 5
              WHEN 'kestrel express' THEN 14 + c.miles / 120
              WHEN 'tidewater economy' THEN 40 + c.miles / 15
              WHEN 'tidewater standard' THEN 28 + c.miles / 20
              ELSE 12
            END AS usual_hours
          FROM carried c
        ), booked AS (
          SELECT f.*, CASE
              WHEN f.fate = 'forgotten' THEN NULL
              WHEN f.fate = 'cancelled' AND volume_seed.rnd(f.n, 'cancel') < 0.4 THEN NULL
              ELSE date_trunc('milliseconds', f.created_at
                + interval '1 minute' * (1 + 60 * power(volume_seed.rnd(f.n, 'booking'), 2)))
            END AS booked_at
          FROM fated f
        )
        SELECT n, volume_seed.id('shipment', n) AS id, volume_seed.id('leg', n) AS leg_id,
          customer, origin, destination, miles, zone, service, carrier, fate, is_order,
          created_at, booked_at,
          CASE WHEN fate = 'cancelled' THEN date_trunc('milliseconds', coalesce(booked_at, created_at)
            + interval '1 minute' * (5 + 100 * volume_seed.rnd(n, 'cancelled'))) END AS cancelled_at,
          date_trunc('minute', booked_at
            + interval '1 hour' * (2 + 18 * volume_seed.rnd(n, 'pickup'))) AS pickup_at,
          usual_hours
            * exp(0.22 * volume_seed.normal(n, 'hours'))
            * CASE fate WHEN 'problem' THEN 1.6 WHEN 'attempt' THEN 1.35 ELSE 1 END AS hours,
          date_trunc('hour', booked_at + interval '1 hour' * (20 + 1.3 * usual_hours)) AS promised_at,
          5 + floor(4 * volume_seed.rnd(n, 'scans'))::int + floor(miles / 900)::int AS scans,
          CASE WHEN is_order THEN 1
            ELSE 1 + (volume_seed.rnd(n, 'parcels') < 0.2)::int
              + (volume_seed.rnd(n, 'parcels') < 0.05)::int END AS parcels
        FROM booked
        ORDER BY n;
        ALTER TABLE volume_seed.shipments ADD PRIMARY KEY (n);
        ANALYZE volume_seed.shipments;`,
    },
    {
      // Priced like the application does it, except that the zone comes from the distance.
      name: 'parcels and prices',
      sql: `
        CREATE UNLOGGED TABLE volume_seed.parcels AS
        SELECT s.n, number, size.grams, size.length_mm, size.width_mm, size.height_mm,
          ceil(greatest(size.grams / 453.59237,
            size.length_mm::float8 * size.width_mm * size.height_mm / 16387.064 / 139))::int AS pounds
        FROM volume_seed.shipments s
        CROSS JOIN LATERAL generate_series(1, s.parcels) AS number
        CROSS JOIN LATERAL (SELECT s.n * 10 + number AS key) k
        CROSS JOIN LATERAL (
          SELECT (80000 + 820000 * power(volume_seed.rnd(k.key, 'grams'), 2))::int AS grams,
            1200 AS length_mm, 1000 AS width_mm,
            300 + 10 * floor(120 * volume_seed.rnd(k.key, 'height'))::int AS height_mm
          WHERE s.carrier = 'tidewater'
          UNION ALL
          SELECT (300 + 21000 * power(volume_seed.rnd(k.key, 'grams'), 3))::int,
            150 + 10 * floor(35 * volume_seed.rnd(k.key, 'length'))::int,
            100 + 10 * floor(25 * volume_seed.rnd(k.key, 'width'))::int,
            50 + 10 * floor(20 * volume_seed.rnd(k.key, 'height'))::int
          WHERE s.carrier <> 'tidewater'
        ) size;

        CREATE UNLOGGED TABLE volume_seed.prices AS
        SELECT n, base_cents, round(base_cents * card.fuel_surcharge_bps / 10000.0)::int AS fuel_cents
        FROM (SELECT id, fuel_surcharge_bps FROM rate_cards
          WHERE customer_id IS NULL AND withdrawn_at IS NULL ORDER BY valid_from DESC LIMIT 1) card
        CROSS JOIN LATERAL (
          SELECT p.n, sum(line.price_cents)::int AS base_cents
          FROM volume_seed.parcels p
          JOIN volume_seed.shipments s USING (n)
          CROSS JOIN LATERAL (
            SELECT l.price_cents FROM rate_card_lines l
            WHERE l.rate_card_id = card.id AND l.service_level = s.service::service_level
              AND l.zone = s.zone AND l.max_weight_lb >= least(p.pounds, 5000)
            ORDER BY l.max_weight_lb LIMIT 1
          ) line
          WHERE s.booked_at IS NOT NULL
          GROUP BY p.n
        ) b;
        ALTER TABLE volume_seed.prices ADD PRIMARY KEY (n);
        ANALYZE volume_seed.parcels, volume_seed.prices;`,
    },
    {
      // Our own drivers collect in the city in the morning and deliver on the way back.
      name: 'routes',
      sql: `
        CREATE UNLOGGED TABLE volume_seed.stops AS
        WITH own AS (
          SELECT s.n, s.leg_id, s.origin AS place, p.time_zone,
            (s.booked_at AT TIME ZONE p.time_zone)::date + 1 AS day
          FROM volume_seed.shipments s JOIN volume_seed.places p ON p.n = s.origin
          WHERE s.carrier = 'own_fleet' AND s.booked_at IS NOT NULL AND s.cancelled_at IS NULL
        ), lined_up AS (
          SELECT *, (row_number() OVER (PARTITION BY place, day ORDER BY n) - 1)::int AS in_line
          FROM own
        ), routed AS (
          SELECT n, leg_id, place, day, in_line / ${LEGS_PER_ROUTE} AS route,
            in_line % ${LEGS_PER_ROUTE} + 1 AS spot, time_zone,
            count(*) OVER (PARTITION BY place, day, in_line / ${LEGS_PER_ROUTE})::int AS legs,
            (day - date '2000-01-01') * 10000::bigint + place * 100 + in_line / ${LEGS_PER_ROUTE}
              AS route_key
          FROM lined_up
        )
        SELECT n, leg_id, place, day, route, spot, legs, route_key, start_at,
          start_at + interval '14 minutes' * spot AS picked_up_at,
          start_at + interval '14 minutes' * legs + interval '17 minutes' * spot AS delivered_at
        FROM routed
        CROSS JOIN LATERAL (SELECT date_trunc('second', (day + time '08:00') AT TIME ZONE time_zone
          + interval '1 hour' * volume_seed.rnd(route_key, 'start')) AS start_at) t;
        ANALYZE volume_seed.stops;`,
    },
    {
      // What the carriers report. Some scans are missing, and some come hours late.
      name: 'reports',
      sql: `
        CREATE UNLOGGED TABLE volume_seed.reports AS
        WITH planned AS (
          SELECT s.n, s.n * 100 + r.k AS key, r.k, r.what, r.status, s.carrier, s.leg_id,
            s.origin, s.destination, r.part,
            CASE WHEN r.k = 0 THEN s.booked_at + interval '5 minutes'
              ELSE s.pickup_at + interval '1 hour' * s.hours * r.part END AS at
          FROM volume_seed.shipments s
          CROSS JOIN LATERAL (
            SELECT 0 AS k, 'label' AS what, NULL AS status, 0::float8 AS part
            UNION ALL SELECT 1, 'picked_up', 'picked_up', 0
            UNION ALL SELECT 10 + i, 'in_transit', 'in_transit',
              0.04 + 0.82 * (i - 0.6 * volume_seed.rnd(s.n * 100 + i, 'scan')) / s.scans
              FROM generate_series(1, s.scans) AS i WHERE s.fate <> 'lost' OR i <= s.scans / 2
            UNION ALL SELECT 50, 'problem', 'exception', 0.5 WHERE s.fate = 'problem'
            UNION ALL SELECT 51, 'lost', 'exception', 0.9 WHERE s.fate = 'lost'
            UNION ALL SELECT 60, 'out_for_delivery', 'out_for_delivery', 0.9 WHERE s.fate <> 'lost'
            UNION ALL SELECT 61, 'attempt', 'exception', 0.93 WHERE s.fate = 'attempt'
            UNION ALL SELECT 62, 'out_for_delivery', 'out_for_delivery', 0.97
              WHERE s.fate = 'attempt'
            UNION ALL SELECT 70, 'delivered', 'delivered', 1 WHERE s.fate <> 'lost'
          ) r
          WHERE s.carrier <> 'own_fleet' AND s.booked_at IS NOT NULL
            AND (s.cancelled_at IS NULL OR r.k = 0)
        ), sent AS (
          SELECT n, k, what, status::shipment_status AS status, carrier, leg_id,
            date_trunc(CASE carrier WHEN 'tidewater' THEN 'minute' ELSE 'second' END, at) AS at,
            CASE WHEN part < 0.35 THEN origin WHEN part > 0.8 THEN destination
              ELSE 1 + floor(volume_seed.rnd(key, 'hub') * ${warehouses})::int END AS place,
            CASE
              WHEN what = 'in_transit' AND volume_seed.rnd(key, 'late') < 0.04
                THEN interval '1 hour' * (3 + 27 * volume_seed.rnd(key, 'delay'))
              WHEN carrier = 'tidewater' THEN interval '15 minutes' * volume_seed.rnd(key, 'delay')
              ELSE interval '1 second' * (1 + 40 * volume_seed.rnd(key, 'delay'))
            END AS delay,
            what IN ('picked_up', 'in_transit', 'out_for_delivery')
              AND volume_seed.rnd(key, 'missing') < 0.025 AS is_missing
          FROM planned
        ), received AS (
          SELECT *, date_trunc('milliseconds', at + interval '1 minute'
            * (carrier = 'tidewater')::int + delay) AS received_at
          FROM sent WHERE NOT is_missing
        )
        SELECT n, k, what, status, carrier, leg_id, place, at, received_at,
          -- An older report than the one before it only goes into the timeline. See ADR 0006.
          status IS NOT NULL AND at > coalesce(max(at) FILTER (WHERE status IS NOT NULL) OVER (
            PARTITION BY n ORDER BY received_at, at, k
            ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), '-infinity') AS counts
        FROM received
        WHERE received_at < ${until};
        ANALYZE volume_seed.reports;`,
    },
    {
      name: 'status changes',
      sql: `
        CREATE UNLOGGED TABLE volume_seed.changes AS
        SELECT n, row_number() OVER own AS seq, lag(status) OVER own AS from_status,
          status AS to_status, at, recorded_at, source, reason
        FROM (
          SELECT n, 0 AS step, 'created'::shipment_status AS status, created_at AS at,
            created_at AS recorded_at, 'user' AS source, NULL AS reason
          FROM volume_seed.shipments
          UNION ALL
          SELECT n, 1, 'booked', booked_at, booked_at, 'user', NULL
          FROM volume_seed.shipments WHERE booked_at IS NOT NULL
          UNION ALL
          SELECT n, 2, 'cancelled', cancelled_at, cancelled_at, 'user',
            volume_seed.pick(ARRAY['Ordered twice', 'Wrong address', 'No longer needed'], n, 'reason')
          FROM volume_seed.shipments WHERE cancelled_at IS NOT NULL
          UNION ALL
          SELECT n, 3, status, at, received_at, 'carrier:' || carrier, CASE what
              WHEN 'problem' THEN 'The parcel was damaged on the way'
              WHEN 'lost' THEN 'The parcel is lost'
              WHEN 'attempt' THEN 'Nobody could receive the parcel' END
          FROM (SELECT *, lag(status) OVER (PARTITION BY n ORDER BY at) AS before
            FROM volume_seed.reports WHERE counts) r
          WHERE status IS DISTINCT FROM before
          UNION ALL
          SELECT n, 3, 'picked_up', picked_up_at, picked_up_at, 'driver', NULL
          FROM volume_seed.stops WHERE picked_up_at < ${until}
          UNION ALL
          SELECT n, 3, 'delivered', delivered_at, delivered_at, 'driver', NULL
          FROM volume_seed.stops WHERE delivered_at < ${until}
        ) c
        WINDOW own AS (PARTITION BY n ORDER BY step, at);

        CREATE UNLOGGED TABLE volume_seed.outcomes AS
        SELECT DISTINCT ON (c.n) c.n, c.to_status AS status, c.at,
          greatest(c.at, r.last_report) AS leg_at,
          CASE WHEN c.to_status = 'delivered' THEN c.at END AS delivered_at
        FROM volume_seed.changes c
        LEFT JOIN (SELECT n, max(at) AS last_report FROM volume_seed.reports WHERE counts GROUP BY n) r
          USING (n)
        ORDER BY c.n, c.seq DESC;
        ALTER TABLE volume_seed.outcomes ADD PRIMARY KEY (n);
        ANALYZE volume_seed.changes, volume_seed.outcomes;`,
    },
    {
      // An order becomes its shipment when it is packed. Some of the last ones are still open.
      name: 'orders',
      sql: `
        CREATE UNLOGGED TABLE volume_seed.skus AS
        SELECT row_number() OVER (ORDER BY c.n, i) AS n, volume_seed.id('sku', c.n * 1000 + i) AS id,
          c.n AS customer, i AS number, c.home AS place, size.skus,
          1 + floor(volume_seed.rnd(c.n * 1000 + i, 'bin') * 60)::int AS bin
        FROM volume_seed.customers c
        CROSS JOIN LATERAL (SELECT 30 + floor(120 * volume_seed.rnd(c.n, 'skus'))::int AS skus) size
        CROSS JOIN LATERAL generate_series(0, size.skus - 1) AS i
        WHERE c.has_stock;
        ALTER TABLE volume_seed.skus ADD PRIMARY KEY (customer, number);

        CREATE UNLOGGED TABLE volume_seed.orders AS
        WITH sent AS (
          SELECT s.n AS key, s.n AS shipment, s.customer, s.origin AS place, s.destination, s.service,
            CASE WHEN leaves.at < ${until} AND s.cancelled_at IS NULL THEN 'dispatched'
              ELSE 'packed' END AS status,
            s.created_at - interval '1 hour' * (3 + 27 * volume_seed.rnd(s.n, 'ordered')) AS created_at,
            s.created_at AS packed_at, leaves.at AS leaves_at
          FROM volume_seed.shipments s
          LEFT JOIN volume_seed.stops t USING (n)
          CROSS JOIN LATERAL (SELECT coalesce(t.picked_up_at, s.pickup_at)
            - interval '5 minutes' AS at) leaves
          WHERE s.is_order
        ), open AS (
          SELECT ${shipments} * 2::bigint + i AS key, NULL::bigint AS shipment, c.n AS customer,
            c.home AS place, 1 + floor(volume_seed.rnd(i, 'open to') * ${warehouses})::int
              AS destination,
            'standard' AS service, CASE i % 2 WHEN 0 THEN 'new' ELSE 'allocated' END AS status,
            ${until} - interval '1 hour' * (1 + 20 * volume_seed.rnd(i, 'open since')) AS created_at,
            NULL::timestamptz AS packed_at, NULL::timestamptz AS leaves_at
          FROM generate_series(1, ${Math.ceil(shipments / 500)}) AS i
          JOIN volume_seed.customer_slots s
            ON s.slot = floor(volume_seed.rnd(i, 'open for') * 10000)::int
          JOIN volume_seed.customers c ON c.n = s.customer AND c.has_stock
        )
        SELECT key, volume_seed.id('order', key) AS id, next_order_reference() AS reference, shipment,
          customer, place, destination, service, status, created_at,
          CASE WHEN status <> 'new' THEN created_at + interval '10 minutes' END AS allocated_at,
          packed_at - interval '40 minutes' AS picked_at, packed_at,
          CASE WHEN status = 'dispatched' THEN leaves_at END AS dispatched_at
        FROM (SELECT key, shipment, customer, place, destination, service, status,
            date_trunc('milliseconds', created_at) AS created_at, packed_at, leaves_at
          FROM (SELECT * FROM sent UNION ALL SELECT * FROM open) o
          ORDER BY created_at, key) o;
        ALTER TABLE volume_seed.orders ADD PRIMARY KEY (key);

        -- The steps of 7 keep the items of one order apart. A few items sell much more.
        CREATE UNLOGGED TABLE volume_seed.order_lines AS
        SELECT o.key, line, o.key * 10 + line AS line_key, s.id AS sku_id, s.customer, s.place, s.bin,
          1 + floor(5 * power(volume_seed.rnd(o.key * 10 + line, 'quantity'), 2))::int AS quantity
        FROM volume_seed.orders o
        JOIN volume_seed.skus one ON one.customer = o.customer AND one.number = 0
        CROSS JOIN LATERAL generate_series(0, floor(3 * volume_seed.rnd(o.key, 'lines'))::int) AS line
        JOIN volume_seed.skus s ON s.customer = o.customer AND s.number =
          (floor(one.skus * power(volume_seed.rnd(o.key, 'item'), 2))::int + line * 7) % one.skus;
        CREATE INDEX ON volume_seed.order_lines (key);
        ANALYZE volume_seed.skus, volume_seed.orders, volume_seed.order_lines;`,
    },
    {
      // Every customer sends once a month what the orders of that month need, and a little more.
      name: 'receipts',
      sql: `
        CREATE UNLOGGED TABLE volume_seed.receipts AS
        SELECT row_number() OVER (ORDER BY first_order, customer) AS n, customer, place, month,
          first_order - interval '2 hours' AS completed_at
        FROM (
          SELECT customer, place, date_trunc('month', created_at) AS month,
            min(created_at) AS first_order
          FROM volume_seed.orders GROUP BY customer, place, month
        ) m;

        CREATE UNLOGGED TABLE volume_seed.receipt_lines AS
        SELECT r.n, l.sku_id, l.bin,
          sum(l.quantity)::int + floor(40 * volume_seed.rnd(min(l.line_key), 'spare'))::int AS quantity
        FROM volume_seed.order_lines l
        JOIN volume_seed.orders o USING (key)
        JOIN volume_seed.receipts r
          ON r.customer = o.customer AND r.month = date_trunc('month', o.created_at)
        GROUP BY r.n, l.sku_id, l.bin;`,
    },
  ];
}

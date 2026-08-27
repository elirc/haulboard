# Data model

The Prisma schema in `packages/db/prisma/schema` is the source of truth, with one
file per domain. This page explains the shape and the conventions.

## Conventions

- **Keys.** UUIDs for anything a user or another system can refer to. Append-only,
  high-volume tables (`tracking_events`, `stock_movements`, `audit_log`,
  `outbox_events`) use a `bigint` identity.
- **References.** People use readable references: `SHP-00012345`, `INV-2026-000123`,
  `ORD-0004512`, `RCV-00000871`. They come from sequences and are unique. Only invoice
  numbers must not have gaps, so they come from `invoice_counters`.
- **Money.** Integer minor units in `*_cents`, with a `currency` column. Never a float.
- **Time.** `timestamptz`, stored in UTC. A warehouse has a time zone, used only
  for display and for daily cut-offs.
- **Tenancy.** `customer_id` on every row that belongs to a customer, including
  child tables that are queried on their own.
- **Deletes.** Business rows are not deleted. They are cancelled, deactivated or
  revoked, with a timestamp.
- **Names.** `snake_case` in the database, `camelCase` in code, joined by `@map`.

## Core tables

```mermaid
erDiagram
  customers ||--o{ users : has
  customers ||--o{ customer_addresses : has
  customers ||--o{ quotes : requests
  customers ||--o{ shipments : owns
  quotes ||--o{ quote_options : offers
  quotes |o--o| shipments : becomes
  shipments ||--|{ shipment_legs : "moves in"
  shipments ||--|{ parcels : contains
  shipments ||--o{ shipment_status_history : records
  shipments ||--o{ shipment_exceptions : "goes wrong"
  shipment_exceptions ||--o{ exception_notes : has
  shipments ||--o{ tracking_events : "tracked by"
  shipments ||--o| tracking_links : "followed by"
  shipment_legs }o--o| carriers : "moved by"
  shipment_legs ||--o| carrier_labels : has
```

| Table | Notes |
| --- | --- |
| `customers` | Account. `code`, billing terms, currency, status. `billing_cycle` says whether it gets an invoice each month or after each delivery |
| `users` | One role each. `customer_id` is set only for the `customer` role. No password hash until the user has chosen a password |
| `sessions` | Hash of the session token, expiry, last seen |
| `password_tokens` | Hash of the token in a set-password link, the admin who made it, expiry. At most one per user, deleted when used or when that admin leaves |
| `quotes`, `quote_options` | A quote expires after 7 days and can be booked once. That makes a new shipment, or books the one in `for_shipment_id`. Each option is one carrier service, with its service level, our price, how much of it is fuel, the rate card it comes from, and what the carrier charges us. `missing_carriers` names who did not answer |
| `shipments` | Status, origin and destination snapshot, service level, promised date, `status_occurred_at` |
| `shipment_legs` | Ordered by `sequence`. Status and `status_occurred_at` of its own. Moved by a carrier or by our fleet, which has the goods since `started_at`. A replaced leg stays, with `replaced_at` set, and its `sequence` is not used again |
| `parcels` | Weight in grams, size in millimetres |
| `shipment_status_history` | From (empty for the creation), to, source, who, when it happened, when we heard |
| `shipment_exceptions` | One row for each time that a shipment had a problem: which leg, why, who takes care of it, how it ended. A unique index allows one open row per shipment. See [Exceptions](shipment-state-machine.md#exceptions) |
| `exception_notes` | What dispatchers found out. Never shown to customers |
| `lane_durations` | Median time from a status to the delivery, for each lane and service level. Counted every night |
| `tracking_events` | About 10 per shipment. By far the largest table |
| `tracking_links` | Token of the public page of a shipment. At most one per shipment, deleted when somebody turns it off. It opens nothing from 90 days after the end of the journey |

## Warehouse tables

```mermaid
erDiagram
  warehouses ||--o{ bins : contains
  customers ||--o{ skus : owns
  skus ||--o{ stock_levels : "held as"
  bins ||--o{ stock_levels : holds
  skus ||--o{ stock_movements : "changed by"
  bins ||--o{ stock_movements : "changed by"
  customers ||--o{ inbound_receipts : announces
  warehouses ||--o{ inbound_receipts : receives
  inbound_receipts ||--|{ inbound_receipt_lines : lists
  skus ||--o{ inbound_receipt_lines : "counted as"
  customers ||--o{ orders : places
  orders ||--|{ order_lines : lists
  order_lines ||--o{ pick_tasks : "picked by"
  stock_levels ||--o{ pick_tasks : "allocated to"
  orders ||--o{ packages : "packed into"
  packages ||--|{ package_lines : holds
  skus ||--o{ package_lines : "packed as"
  packages }|--|| shipments : "sent as"
```

`stock_levels` has one row per SKU and bin, with `on_hand` and `reserved`.
Available stock is `on_hand - reserved`. Both are changed only through
`StockService`, which also writes a `stock_movements` row, so the sum of the
movements always equals `on_hand`.

| `StockService` | `on_hand` | `reserved` | Refused when |
| --- | --- | --- | --- |
| `receive` | + | | |
| `move` | - in one bin, + in the other | | not enough available, or the bins are in different warehouses |
| `move` with `reserved` | - in one bin, + in the other | - in one bin, + in the other | not enough reserved, or the bins are in different warehouses |
| `reserve` | | + | not enough available |
| `release` | | - | not enough reserved |
| `ship` | - | - | not enough reserved |
| `adjust` | + or - | | `on_hand` is not what the person saw, or would drop below `reserved` |

A movement stores the change to both numbers (`on_hand_change` and
`reserved_change`), so `reserved` can be checked in the same way. Movements are
append-only, and a trigger refuses updates and deletes. A mistake is corrected with
another movement.

Rules for code that changes stock:

- **Lock first, then decide.** `StockService` takes row locks
  (`FOR NO KEY UPDATE`) in the order SKU, bin, and only then looks at the numbers.
  A number that you read before that, for a screen or to choose a bin, may be old.
- **One call per transaction**, with all its lines. The fixed lock order prevents
  deadlocks inside a call, not between two calls. A second call is fine when it only
  touches rows that the first one has locked.
- **Your own row first.** Lock the order or receipt and check its status, then call
  `StockService`. It does not notice when the same work is sent twice.
- **One cause from `reserve` to `ship`.** `reserved` is only a number. Who holds it is
  the sum of `reserved_change` per cause, and that works only if picking, releasing
  and shipping name the same order as the reservation did.
- Check constraints keep `on_hand` at zero or more and `reserved` between zero and
  `on_hand`. They are there for the day that somebody forgets the rules above.

`stock_levels` and `stock_movements` carry `customer_id`. Their foreign key covers
`(sku_id, customer_id)`, so the account always is the one that owns the SKU.

### Receiving and putaway

| Receipt is | From | What it means |
| --- | --- | --- |
| `expected` | announced by the customer or by staff | Nothing is here yet |
| `arrived` | `arrive`, with a dock bin | The goods stand on the dock and are not in stock |
| `counting` | the first count | Each line gets a `counted_quantity`, which can still be corrected |
| `completed` | `complete`, when every line is counted | What was counted is in stock, in the dock bin |

- The count goes into stock, not the announcement. The difference stays on the line, and
  `receipt.completed` says how many lines differ. After that, a wrong count is corrected
  with an adjustment.
- Completing locks the receipt and does nothing when it is completed already, so the
  goods come in once.
- A count is a total. Whoever sends one says which count they saw before, and is refused
  when somebody else has counted in between, so that two people who share a line do not
  overwrite each other.
- Customers see the counts when the receipt is completed. Before that, half of a count
  would look as if goods were missing.
- An item that nobody announced gets a line with `expected_quantity` 0.
- **Putaway has no table.** The list of work is the available stock in the dock bins, and
  putting away is a `move` to a storage bin. We suggest a bin that has the same item, and
  otherwise an empty one. Bins have no size, so whether it fits is up to the person.

### Orders and allocation

An order starts as `new`. Allocating it reserves every unit and writes one `pick_tasks`
row per item and bin, or changes nothing and names the items that are short.

- An order of a suspended account is not allocated, because it could not get a shipment.
- Bins are chosen under the lock: `StockService.lockAvailable`, then the choice in
  `pick-plan.ts`, then `reserve`. Choosing first and locking later would refuse an order
  because of one bin, although the next bin has the goods.
- Only `storage` bins count. Goods on the dock can always be put away, because no order
  holds them.
- We take one bin that has the whole quantity, and of several the one with the fewest
  units. When none has enough, we start with the fullest.
- A task remembers the bin of a reservation. Whoever moves reserved goods has to update it.

### Picking

A picker asks for the next task, in the order of the bin codes, walks to the bin, and
confirms how many units went into which packing bin. The order is `picking` from its first
task and `picked` after its last one.

- The picked units stay reserved and move to the packing bin. The task keeps that bin in
  `packing_bin_id`, because that is where packing finds them.
- **A short pick** releases the units that were not there, and the order goes on without
  them. The stock still counts them, so the shelf has to be counted and adjusted. That
  works now, because nothing holds them any more.
- A picker has one task at a time and can put it back.
- When not one unit was found, the order ends as `cancelled`. There is nothing to pack,
  and its reservations are gone already.

### Packing

`POST /api/orders/:id/pack` takes all packages of an order at once. Together they hold
exactly what was picked, or the answer names each item that differs.

- In the same transaction, `ShipmentsService.createIn` creates one shipment, from the
  warehouse to the address of the order, with one parcel per package. Shipments know
  nothing about orders. The number of the order is in the description of each parcel.
- The goods stay reserved in the packing bin until they leave the building.
- When the shipment is cancelled, the order stays `packed`, and
  `POST /api/orders/:id/shipment` gives the same packages a new one.

### Dispatch

`POST /api/orders/:id/dispatch` says that the packages leave the building.

- `ShipmentStatusService.assertCanLeave` comes first, and keeps the shipment locked until
  the end. So nobody cancels it at the same moment, and goods without a carrier or without
  a label stay here.
- `StockService.ship` then takes the picked units out of the packing bins.
- Nothing here changes the status of the shipment. The pickup is a report of the carrier
  or the driver.
- Locks are taken in the order: order, shipment, stock.

## Fleet tables

```mermaid
erDiagram
  users ||--o| drivers : "drives as"
  drivers ||--o{ driver_assignments : has
  vehicles ||--o{ driver_assignments : has
  driver_assignments |o--o{ routes : "used by"
  warehouses ||--o{ routes : "start of"
  routes ||--o{ route_stops : lists
  shipment_legs ||--o{ route_stops : "moved by"
  route_stops ||--o| proofs_of_delivery : "proved by"
```

| Table | Notes |
| --- | --- |
| `vehicles` | Code and license plate |
| `drivers` | Phone number. The name and the role are in `users`, and a disabled user gets no routes |
| `driver_assignments` | Driver, vehicle and day. Unique per driver and day, and per vehicle and day |
| `routes` | Day, warehouse, name, status (`draft`, `started`, `finished`), `version` |
| `route_stops` | Ordered by `position`. `pickup` or `delivery` of one leg. Status (`planned`, `arrived`, `completed`, `failed`), times, and the reason of a failure |
| `proofs_of_delivery` | One per completed delivery: who took the goods, and the storage keys of a photo, a signature or both |

- **Days.** `day` is a calendar day in the time zone of the warehouse. A route starts on
  its own day only, because the vehicle was taken for that day.
- **A leg is on one route at most.** An exclusion constraint on `route_stops` refuses two
  stops with the same leg and different routes. Every leg on a route has a `delivery`
  stop. It also has a `pickup` stop, unless the driver loads the goods at the warehouse.
  After a failed delivery the same leg goes out again, so only stops that are still open
  count. The old stop stays as the record.
- **An assignment lives as long as a route uses it.** A driver can have several routes on
  one day, all in the same vehicle. The last route to let go deletes the assignment.
  `routes` refers to `(assignment_id, day)`, so it cannot use the vehicle of another day.
- **Versions.** `version` goes up with every change to a route. A change names the version
  that the dispatcher was looking at, and is refused when it is an old one.
- **Times of a stop** come from the driver's phone, because a report can arrive late. They
  are never before the previous step or in the future, whatever the phone says.
- **Files** are not in the database. `FileStorage` keeps them in the folder `STORAGE_DIR`,
  under random names. A file is stored before the row that names it, so a crash in between
  can leave a file that nobody uses, but never a proof without its picture.
- Rows of the fleet have no `customer_id`: one route carries goods of several customers.

## Integration tables

| Table | Notes |
| --- | --- |
| `carriers` | Pronghorn, Tidewater, Kestrel and our own fleet |
| `carrier_calls` | One row per outbound call: operation, duration, outcome |
| `carrier_labels` | One per leg that an outside carrier moves: state, the document, and why the last try failed. The tracking number is on the leg |
| `tracking_polls` | When we last asked Tidewater about a leg, and saved the answer |
| `inbound_webhook_receipts` | Raw body, signature and processing state of each carrier webhook, repeats included |
| `webhook_subscriptions` | Customer URL, event types, signing secret, status, and since when it fails |
| `webhook_deliveries` | One per event and subscription, with attempts, next try and the last answer. Also the queue for them |
| `webhook_dead_letters` | Deliveries that used up their attempts, with all that it takes to send them again. Sending one again takes it out |
| `outbox_events` | Domain events, waiting for the relay or relayed in the last 7 days |
| `processed_events` | Consumer and event id, for idempotent consumers |

## Billing, notifications and the rest

`rate_cards`, `rate_card_lines`, `charges`, `invoices`, `invoice_counters`,
`payments`, `notifications`, `notification_preferences`, `notification_contacts`,
`outbound_messages`,
`api_keys`, `idempotency_keys`, `audit_log`, `daily_shipment_stats`,
`daily_warehouse_stats`, `feature_flags`.

An API key belongs to an account, not to the person who created it, so it goes on working
when they leave. `last_used_at` is up to a minute behind. A revoked key keeps its row,
because the audit log refers to it.

A notification belongs to one user, not to an account, and is read by `user_id`.
`notification_preferences` holds only what someone changed; the defaults are in
`packages/contracts`. `notification_contacts` holds the phone number and time zone
that someone gave us for texts.

`outbound_messages` has one row per email or text and is also the queue for them:
the `messages` job sends the rows whose `send_at` has passed. Rows with `secret` set
lose their body once they are no longer `queued`. While the worker stands still, nothing
is sent, so a password link in such a row stays readable for as long as that takes.

**Rate cards.** A card belongs to one customer, or to nobody: that is the default
card, used by every customer without a card of their own. `valid_from` and
`valid_to` are calendar days in UTC, both included, and a constraint stops two cards
of the same customer and currency from covering the same day. Each
`rate_card_lines` row is a price per parcel for a service level, a zone (1 to 8) and
a weight band. Bands are in whole pounds, not grams, because that is the unit we bill
in. A line holds only the top of its band, so bands cannot overlap or leave a gap.
A saved card never changes, because quotes refer to it. It can only end sooner.
A card with a mistake in it can be withdrawn until the day before it starts: the row
stays, no price comes from it, and its days are free for the right card. From its first
day on, a card counts. So let new prices start tomorrow or later, or a mistake stays
until midnight UTC.

**Charges.** A charge belongs to one customer, usually for one shipment (storage has
none), and has a type: `base`, `fuel`, `accessorial`, `storage`, `adjustment` or
`cancellation`. A delivery creates `base` and `fuel`. A customer who cancels after the
label was bought gets a `cancellation` charge. A unique index allows each of these once
per shipment. `base` and `fuel` add up to the price agreed at booking, if there was one.
What a charge says never changes. A correction is a new `adjustment`, below zero for a credit.

**Invoices.** An invoice collects every charge of a customer that is not on an invoice yet and was
incurred before the end of the period, however old it is. `incurred_at` is when the
service happened, not when we heard about it: a delivery of 30 June that a carrier
reports on 1 July is on the June invoice, or on the next one if June is already out. An
issued invoice never changes either, apart from its status and what is paid.

A customer with the billing cycle `per_delivery` gets an invoice with each delivery, with
everything that is open by then. It is made in the same transaction as the charges, so one
event makes one invoice. The monthly run includes these customers too. It collects what comes
after their last delivery, such as a cancellation.

If that invoice cannot be made, the charges are not saved either. So when a delivery of such a
customer has no charge, look for a failed job in the queue `events.billing`. Redis keeps it for
7 days.

There is no table for the lines. A charge has an `invoice_id`, so it cannot be on two
invoices, and a foreign key over three columns keeps it with its own customer and
currency. The name and email of the customer are copied to the invoice. The total is
always above zero: when the credits are larger, everything waits for the next invoice.

**Payments.** A customer pays an invoice at once or in parts. Each try is a row in
`payments`, `pending` until the payment provider has answered. The `payments` job talks to
the provider, and never a request. The invoice counts what is paid (`paid_cents`) and what is
under way (`pending_cents`), and a constraint keeps the two together at or below the total. An
invoice is `paid` when all of it is. Paid in part, it stays `issued` or `overdue`.

- The browser sends an `Idempotency-Key`. The same key again is the same payment.
- When the provider does not answer, we repeat the payment with the same id, at first after
  15 seconds and later every hour. We stop 20 hours after the first call, because the
  provider forgets an id after a day, and would then take the money again.
- Without an answer, a payment never becomes `failed`, because the money may be taken. After
  the 20 hours it stays `pending`, without a `next_try_at`, until somebody has asked the
  provider. Its amount stays set aside.
- An invoice does not become `overdue` while payments for all of it are under way.
- We never see a card number, only a token, and we erase that with the answer.

The provider is a mock. Set `PAYMENT_FAILURES` to `flaky` or `down` to see it fail.

## What we delete

The `housekeeping` job runs once a day and deletes in batches:

| Rows | When | Why then |
| --- | --- | --- |
| `outbox_events` | 7 days after they were relayed, never before | Consumers have their own copy. A week is for looking into a problem |
| `processed_events` | after 30 days | Without its marker, an event could be handled twice. Repeats come within hours, except when somebody starts an old failed job again |
| `sessions`, `password_tokens` | when they have expired | They no longer work |
| `carrier_calls` | after 30 days | Long enough to compare a bad week with the one before it |
| `tracking_polls` | after 3 days | A leg on its way gets a new time every few minutes, so an old one belongs to a leg that we no longer ask about |
| `inbound_webhook_receipts` | after 30 days when processed, after 90 when failed, never while pending | The events live on in `tracking_events`. A failed receipt is the only copy of its events |
| `webhook_deliveries` | after 30 days | Long enough to look into a problem. The last try comes within three days, so what is still queued then belongs to a webhook that is off |
| `webhook_dead_letters` | after 90 days | A receiver has little use for an event that is older than that |

A module registers its own tables with `Housekeeping`. If a run fails, the next one
continues with what is left.

## Expected volume

| Table | Rows in the full seed |
| --- | --- |
| `customers` | 200 |
| `warehouses` | 40 |
| `drivers` | 2,000 |
| `shipments` | 500,000 |
| `tracking_events` | 5,000,000 |

Any query or migration on the last two needs a plan for that size.

# Event catalogue

Domain events tell other modules that something happened. They are written to
`outbox_events` in the transaction that made the change, then relayed to one
BullMQ queue per consumer. See [ADR 0003](adr/0003-transactional-outbox.md).

Delivery is **at least once** and order is **not guaranteed**. Consumers must be
idempotent.

## Envelope

```json
{
  "id": "184467",
  "publicId": "c1a5f0de-6d2f-4f0e-9a43-7f7f4f1b2a90",
  "type": "shipment.status_changed",
  "version": 1,
  "occurredAt": "2026-07-14T09:31:07.000Z",
  "customerId": "0b0f3a7e-6a39-4d0b-9c39-0f5a5b8f7e11",
  "aggregate": { "type": "shipment", "id": "5f6c3c1e-3c53-4a53-9d0c-0b2f0f0a7d10" },
  "correlationId": "req_8Zk2",
  "payload": {}
}
```

Adding an optional payload field keeps the version. Removing or renaming one, or
changing its meaning, needs a new version, published next to the old one until
every consumer has moved.

## Events

| Event | Published by | Payload | Consumers |
| --- | --- | --- | --- |
| `shipment.created` | shipments | reference, origin, destination (city, region, postal code, country) | none yet |
| `shipment.booked` | shipments | reference, legs, service level | carriers (labels), webhooks, notifications |
| `shipment.status_changed` | shipments | from, to, occurredAt, source | webhooks, notifications, reporting |
| `shipment.delivered` | shipments | deliveredAt, legs, promisedDate, deliveredBefore | billing, webhooks, notifications, reporting |
| `shipment.exception` | shipments | reason, legId | webhooks, notifications |
| `shipment.cancelled` | shipments | reference, reason, cancelledBy (customer, staff or system) | carriers (void label), billing, webhooks, notifications |
| `shipment.legs_changed` | shipments | reference, legs (the new ones) | carriers (labels) |
| `label.ready` | carriers | shipmentId, legId, trackingNumber | notifications |
| `label.failed` | carriers | shipmentId, legId, operation (buy or void), reason | notifications |
| `tracking.event_recorded` | tracking | shipmentId, legId, carrierId, status (ours, or null), description, location, occurredAt, receivedAt | shipments |
| `route.started` | fleet | routeId, startedAt, stops (stopId, legId, kind) | shipments |
| `stop.completed` | fleet | stopId, legId, kind, completedAt, podId | shipments, tracking |
| `stop.failed` | fleet | stopId, legId, kind, failedAt, reason | shipments, notifications |
| `receipt.completed` | warehouses | receiptId, reference, warehouseId, discrepancies (items that differ) | notifications, billing |
| `order.packed` | warehouses | orderId, reference, packageIds | none yet |
| `order.dispatched` | warehouses | orderId, reference, shipmentIds | webhooks, reporting |
| `stock.low` | warehouses | skuId, available, threshold | notifications |
| `invoice.issued` | billing | invoiceId, number, totalCents, dueDate | notifications, webhooks |
| `invoice.paid` | billing | invoiceId, number, paidAt | notifications |
| `webhook.dead_lettered` | webhooks | deliveryId, subscriptionId, lastError | notifications |

### Notes

- **Webhooks only.** `tracking.event_recorded` is about events that a carrier sends us. The
  ones that we find by polling are in `tracking_events` as well, but they have no event of
  their own. What they change shows up as `shipment.status_changed` and the others, as always.
- **Places, not people.** Events are kept, relayed and sent to customers, so
  `shipment.created` carries places without names, streets or phone numbers.
- **One change, sometimes two events.** Every transition publishes
  `shipment.status_changed`. Reaching `booked`, `delivered`, `exception` or
  `cancelled` also publishes its own event, in the same transaction. A consumer
  listed for both acts on the specific one and ignores the matching
  `status_changed`. A customer who subscribes to both receives both.
- **Labels.** The carriers module tells `ShipmentStatusService` itself when it cannot buy a
  label, in the transaction that publishes `label.failed`. So the shipments module does not
  consume that event. A failed `buy` moves the shipment to `exception`, with a sentence for
  the customer. A failed `void` changes no status. In the event, `reason` is what the
  carrier said, and only for our staff.
- **Delivered twice.** A dispatcher can reopen a delivered shipment, so
  `shipment.delivered` can be published twice for real. The second one has
  `deliveredBefore: true`. Billing creates a shipment's delivery charges once.
- **Billing looks at the shipment as it is now.** If a delivered shipment was reopened
  before billing got to the event, nothing is charged, and the next delivery counts. A
  cancelled shipment costs a fee when `cancelledBy` is `customer` and one of its legs
  has a tracking number.
- **Stops.** `kind` is `pickup` or `delivery`. `route.started` lists the stops in driving
  order. A route has goods of several customers, so its `customerId` is null. When a
  pickup fails, the driver cannot deliver those goods either. That is one problem, so
  there is one `stop.failed`, for the pickup.
- **No person.** Events do not say who was behind a change, because customers receive
  some of them. So the audit log is not a consumer. A service that makes a decision
  writes the audit row itself, in the same transaction.

### Changes to payloads

New fields keep the version, so an event can still be without them: the outbox and the
queues hold events from before the change.

| Since | Event | Version | Change |
| --- | --- | --- | --- |
| 17 Aug | `shipment.delivered` | 1 | New: `deliveredBefore`. Read a missing value as `false` |

### Which events become notifications

The `notifications` consumer tells each person in the app, by email or by text:

| Event | Who | On by default |
| --- | --- | --- |
| `shipment.booked` | users of the account | in the app |
| `shipment.status_changed`, for the steps between booking and delivery | users of the account | nothing |
| `shipment.delivered` | users of the account | in the app |
| `shipment.exception` | users of the account | in the app, email |
| `shipment.exception` | every dispatcher | in the app |
| `shipment.cancelled` | users of the account | in the app |

Customers read the `reason` of an exception or a cancellation word for word, so it
has to be a sentence and not a carrier code.

People can change each of these for themselves. Texts are never on by default and
need a phone number. Disabled users get nothing. The
table is `NOTIFICATION_RULES` in `packages/contracts/src/notifications.ts`. The
consumer does not listen yet to the other events that the catalogue lists for it.

### Email and texts

`MessagesService.queue(tx, messages)` saves emails and texts in `outbound_messages`,
in the transaction of the change they are about. Any module may call it. The
`messages` job looks every two seconds for rows that are due:

- A failed try is repeated after 1 minute, then 2, 4, 8 and so on, with jitter. After
  8 tries, a little over two hours, the message is `failed`. A recipient that the
  provider rejects fails at once.
- Texts are not sent between 21:00 and 08:00 where the recipient is.
- `MessagesService.withdraw(tx, filter)` takes back what still waits. We do that when
  somebody removes or changes their number, when a user is disabled, and when a newer
  password link replaces an older one.
- A message can go out twice if a worker stops between sending it and saving that. The
  provider gets the same message id on every try, so that it can drop the second one.

Nothing leaves the machine: the provider is a mock that writes a log line. Set
`MESSAGE_FAILURES` to `flaky` or `down` to see retries. Admins find every message, its
tries and its last error under `GET /api/admin/messages`.

## What customers can subscribe to

Customer webhooks expose part of the list under stable public names:
`shipment.booked`, `shipment.status_changed`, `shipment.delivered`,
`shipment.exception`, `shipment.cancelled`, `order.dispatched` and
`invoice.issued`.

The public body is not the internal envelope. It carries `id`, `type`,
`createdAt` and `data`. The `id` is a UUID that belongs to the event, not our
internal outbox number, and is the same for every subscription. `createdAt` is when it
happened. Webhooks can arrive twice and in any order, so receivers should remember the
`id` and compare times.

| `type` | `data` |
| --- | --- |
| `shipment.booked` | shipmentId, reference, serviceLevel |
| `shipment.status_changed` | shipmentId, reference, from, to, occurredAt |
| `shipment.delivered` | shipmentId, reference, deliveredAt, promisedDate, deliveredBefore |
| `shipment.exception` | shipmentId, reference, reason |
| `shipment.cancelled` | shipmentId, reference, reason, cancelledBy |
| `order.dispatched` | orderId, shipmentIds |
| `invoice.issued` | invoiceId, number, totalCents, dueDate |
| `webhook.test` | message. Sent by the test button only |

`deliveredBefore` is true when we had reopened a shipment after its first delivery, for
example because the parcel went to the wrong door. Then it is a new delivery with a new
`id`, and not the same webhook again.

Later we may add a field to `data`, or to the body itself, without a word before. So a
receiver ignores what it does not know. We do not take a field away or change its meaning.

`webhook-body.ts` copies these fields one by one, so a new field in our own event stays
with us until we add it there and here.

Each try is signed again with a new time, because retries run for hours:

```
X-Haulboard-Signature: t=1784021467,v1=<hex hmac-sha256 of "t.body">
X-Haulboard-Delivery: <delivery id, the same on every retry>
```

The key is the whole secret, `hbws_` included. Receivers should refuse a `t` that is
more than five minutes old. After a change of the secret we sign with the old one as well
for 24 hours, so there are two `v1` and one that fits is enough. The secret cannot be
changed again during that time, except with `dropOld`. That is for a secret that leaked, and
ends the old one at once.

Any 2xx within 5 seconds counts as delivered. Everything else is a failed try, redirects
included. Failed deliveries are retried after 1 minute, 5 minutes, 30 minutes, 2 hours
and 12 hours, with jitter. `Retry-After` can make a wait longer, up to 12 hours. After
that the delivery is marked as `failed`, and a copy goes to `webhook_dead_letters`.

- **Paused or disabled.** What is waiting stays, and continues when the webhook is on
  again. Events that happen in between are not sent at all, also not later. The API says so
  in `notice` while a webhook is off.
- **Disabled by us.** That happens after 20 failed tries in a row over at least three
  days. The users of the account get an email.
- **Sent again.** Admins find what failed for good in `GET /api/admin/webhook-dead-letters`
  and put it back in the queue with `POST …/:id/redeliver`. It goes out with the same ids and
  all of its tries, once the webhook is on.
- **Test.** Goes out once, also while the webhook is off, and does not count as a failure.

## Queues

| Queue | Producer | Purpose |
| --- | --- | --- |
| `outbox-relay` | repeatable job | Moves outbox rows to consumer queues |
| `events.<consumer>` | relay | One per consumer in the table above |
| `carrier-labels` | events | Buys, fetches and voids labels. See [how we get labels](carriers/README.md#how-we-get-labels) |
| `carrier-polling` | repeatable job | Asks Tidewater for news every five minutes. See [how we poll](carriers/README.md#how-we-poll-tidewater) |
| `inbound-webhooks` | API | Processes stored carrier webhook receipts |
| `webhook-delivery` | repeatable job | Sends the customer webhooks that are due |
| `messages` | repeatable job | Sends the emails and texts that are due |
| `invoices` | repeatable job | Issues the monthly invoices and marks the overdue ones |
| `payments` | repeatable job | Sends payments to the provider until it answers |
| `rollups` | repeatable job | Daily reporting figures |
| `delivery-estimates` | repeatable job | Counts once a day how long shipments take on each lane. See [the estimated date](shipment-state-machine.md#the-estimated-date) |
| `housekeeping` | repeatable job | Deletes old rows once a day. See [the data model](data-model.md#what-we-delete) |

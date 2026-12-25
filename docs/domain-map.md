# Domain map

Each domain has one owner. The owner reviews changes to its module and answers
for its tables.

| Domain | Module | Owns | Depends on |
| --- | --- | --- | --- |
| Identity | `identity` | users, sessions, roles, set-password links | messages |
| Customers | `customers` | customers, addresses | identity |
| Shipments | `shipments` | quotes, shipments, legs, parcels, status history, exceptions | customers, carriers, identity, prices from billing |
| Warehouses | `warehouses` | warehouses, bins, SKUs, stock, receipts, orders, picks, packages | customers, shipments |
| Fleet | `fleet` | vehicles, drivers, routes, stops, proof of delivery | shipments, warehouses, identity |
| Carriers | `carriers` | carrier accounts, labels, call log | none |
| Tracking | `tracking` | tracking events, webhook receipts, public tracking links | shipments, carriers |
| Customer webhooks | `webhooks` | subscriptions, deliveries, dead letters | customers, identity, messages |
| Billing | `billing` | rate cards, charges, invoices, payments | customers, shipments |
| Notifications | `notifications` | notifications, preferences, phone numbers for texts | identity, messages |
| Messages | `messages` | outbound messages (email and SMS) | none |
| Reporting | `reporting` | daily rollups | reads all |
| Audit | `audit` | audit log | identity |
| Public API | `public-api` | API keys, idempotency keys | identity, shipments, tracking |

```mermaid
flowchart TD
  Identity --> Customers
  Identity --> Shipments
  Identity --> Notifications
  Identity --> Audit
  Messages --> Identity
  Messages --> Notifications
  Identity --> PublicApi[Public API]
  Shipments --> PublicApi
  Customers --> Shipments
  Carriers --> Shipments
  Pricing[Billing: prices] --> Shipments
  Shipments --> Warehouses
  Shipments --> Fleet
  Warehouses --> Fleet
  Shipments --> Tracking
  Carriers --> Tracking
  Carriers --> Labels[Carriers: labels]
  Shipments --> Labels
  Shipments -.events.-> Webhooks[Customer webhooks]
  Customers --> Webhooks
  Identity --> Webhooks
  Messages --> Webhooks
  Shipments -.events.-> Billing
  Shipments -.events.-> Notifications
  Fleet -.events.-> Shipments
  Billing -.events.-> Notifications
```

Solid lines are service calls. Dotted lines are domain events.

Shipments and billing need each other: quotes need a price, and charges need the
shipment. So rate cards and prices are a Nest module of their own, `PricingModule`,
which knows customers but not shipments. Import that one to ask for a price.

Shipments and carriers need each other too: quotes need rates, and labels need the
shipment. So labels are a Nest module of their own as well, `LabelsModule`, which knows
both.

## Roles

| Role | Accounts it sees | Typical work |
| --- | --- | --- |
| `customer` | its own | quotes, bookings, tracking, invoices, webhooks, API keys |
| `dispatcher` | all | shipments, legs, routes, driver assignments, exceptions |
| `warehouse` | all, for its warehouse | receiving, putaway, picking, packing |
| `driver` | none; sees its own route | stops, proof of delivery |
| `billing` | all | rate cards, charges, invoices, payments |
| `admin` | all | everything, plus users and queue health |

## Words we use

| Term | Meaning |
| --- | --- |
| Shipment | Goods moving from one address to another for one customer |
| Leg | One part of the journey, moved by one carrier or by our own fleet |
| Order | A customer's request to send stock that we hold. Packing it creates a shipment |
| Receipt | Goods arriving at a warehouse |
| Putaway | Moving received goods from the dock into bins |
| Stop | One visit on a driver's route, tied to a shipment leg |
| POD | Proof of delivery: a photo, a signature, or both |

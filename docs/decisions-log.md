# Decisions log

Smaller decisions made while building, newest last. Anything expensive to reverse
belongs in an [ADR](adr/README.md) instead.

| # | Date | Decision | Why |
| --- | --- | --- | --- |
| 1 | 15 Jun | The team merges into `develop`; `main` only takes release PRs | `main` needs an approving review, and GitHub does not let an account approve its own PRs. The whole simulated team shares one account |
| 2 | 15 Jun | Reviews are left as PR comments that name the reviewer | Same reason: a formal approval needs a second account |
| 3 | 15 Jun | NestJS 11, TypeScript 5.9, Prisma 7 | NestJS 12 ships as ES modules only, and parts of our test and lint tooling do not support newer TypeScript yet |
| 4 | 16 Jun | Host ports 5470, 6470, 3400, 5400 and 4701 to 4703 | They rarely collide with other local projects |
| 5 | 16 Jun | Tests can run jobs in memory; CI also runs them on real Redis | Contributors without Docker can still run most of the suite |
| 6 | 29 Jun | A pickup scan clears an `exception` | A label can fail and be bought again, or a first pickup can be missed. When the carrier then has the goods, there is nothing left to solve |
| 7 | 30 Jun | A shipment has no legs until it is booked | A leg needs a carrier, and before the booking nobody has chosen one |
| 8 | 30 Jun | Lists search with a trigram index (`pg_trgm`) | People paste any part of a reference. `LIKE '%text%'` without it reads all 500,000 shipments |
| 9 | 6 Jul | Nobody can create or book a shipment for a suspended customer, also not one that was created before. Its users can still sign in, and what is booked goes on | A suspension is usually about unpaid invoices. They need to see those, and to follow what is already moving. Booking is where we start to pay, because we buy the label |
| 10 | 25 Jun | The web app has its own small set of components, plain CSS modules and design tokens | A dozen components cover our screens. A library would bring its own look and its own upgrades |
| 11 | 30 Jun | An admin gets a set-password link once and passes it on. It works once, for 72 hours, and only while that admin still is one | We send no real email. The user gets the link in a mock email as well (HB-115). On the day that email is real, the link leaves the answer. The token stands after `#`, so it does not reach server logs |
| 12 | 1 Jul | A customer login never becomes a staff login, or the other way round | One wrong click would open every account to a customer. A person who changes sides gets a new login |
| 13 | 3 Jul | Wrong passwords are limited per 15 minutes: 10 per email and address, 100 per address, 100 per email. An IPv6 address counts as its /64 network | A low limit on the email alone would let anybody lock a user out. While Redis is down there is no limit, because the alternative is that nobody can sign in |
| 14 | 14 Jul | A customer who cancels after the label was bought pays a flat 15.00, in the currency of the shipment. When we cancel, nothing is charged, and billing adds the fee by hand if it was at the customer's request | We have paid for the label and do not always get that back. But we also cancel when the mistake was ours, and a forgotten fee costs less than a wrong one. One amount will do until a customer negotiates their own. Then it belongs on the rate card |
| 15 | 15 Jul | A price agreed at booking is split into transport and fuel with the rate card of that day. Replaced on 5 Aug: a booking now stores its fuel part, and billing uses that | Booking stores one total, and invoices show the fuel separately. The two always add up to the agreed total |
| 16 | 14 Jul | A quote compares all service levels. Each carrier service is sold as one of our levels, and its adapter says which | The price depends on the level. If the level came from the transit time, slow ground service would cost as much as express on short routes |
| 17 | 15 Jul | The promised date is the time of the booking plus the transit time of the carrier | We do not plan pickups yet, so there is no better starting point |
| 18 | 14 Jul | `outbound_messages` is the queue for email and texts, instead of one BullMQ job per message | The row is saved with the change that caused it, so nothing is lost between PostgreSQL and Redis ([ADR 0003](adr/0003-transactional-outbox.md)), and a text can wait all night |
| 19 | 28 Jul | Invoice numbers have no gaps. They come from a row that stays locked until the invoice is saved, and not from a sequence | A sequence leaves a gap when a transaction fails, and somebody will ask about every missing number. The price is that two invoices cannot be saved at the same moment |
| 20 | 30 Jul | The invoices of a month are made from the second day of the next month on | Carriers report some deliveries hours late. One day of waiting puts most of them on the right invoice, and the rest goes on the next one |
| 21 | 30 Jul | An invoice is always above zero. Credits wait for the next charges | We cannot pay money back yet. When a customer leaves with a credit, billing has to do that by hand |
| 22 | 21 Jul | The public API has shapes of its own, and refuses parameters that it does not know | We cannot update the systems of our customers. A field that we rename inside must not reach them, and a typo in a filter must not return everything |
| 23 | 21 Jul | An API key belongs to the account and goes on working when the person who created it leaves | An integration that stops on somebody's last day is worse than a key that has to be replaced. The list shows who created it and when it was last used |

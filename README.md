# Haulboard

Haulboard is a logistics and warehouse management platform for a company that
stores and ships goods on behalf of business customers.

> **This is a training codebase.**
>
> - It contains **intentional flaws**. Do not copy code from it into a real system.
> - It uses **only synthetic data**. Every customer, driver, address and shipment is generated.
> - It is **not for production use**.
> - The credentials in this repository are local development placeholders.

## About the team and the history

The engineers named in commits, pull requests and `CODEOWNERS` are simulated.
They are AI agents working under invented names, and their `@haulboard.example`
addresses do not exist. Commit dates follow a simulated six-sprint calendar.
Pull request and review timestamps on GitHub are the real ones.

The three carriers (Pronghorn Express, Tidewater Freight and Kestrel Courier)
are fictional and exist only as mock services in this repository.

## Run it

You need Docker, or Node 22 with pnpm, PostgreSQL 17 and Redis 7.

```bash
docker compose up --build
```

The web app is at <http://localhost:5400> and the API at <http://localhost:3400>.
The first start migrates the database and adds a few accounts. Every password is
`haulboard-dev`.

| Email                         | Role                            |
| ----------------------------- | ------------------------------- |
| `admin@haulboard.example`     | admin                           |
| `dispatch@haulboard.example`  | dispatcher                      |
| `warehouse@haulboard.example` | warehouse                       |
| `driver@haulboard.example`    | driver                          |
| `billing@haulboard.example`   | billing                         |
| `ops@fernwood.example`        | customer (Fernwood Kitchenware) |
| `ops@quillon.example`         | customer (Quillon Books)        |

To work on the code, keep the databases and carriers in Docker and run the rest
from source:

```bash
cp .env.example .env
docker compose up --detach postgres redis pronghorn tidewater kestrel
pnpm install
pnpm build:packages
pnpm db:migrate && pnpm db:seed
pnpm dev
```

Read [the architecture](docs/architecture.md) next, then the
[domain map](docs/domain-map.md). [CONTRIBUTING](CONTRIBUTING.md) explains how we
work. The [mock carriers](docs/carriers/README.md) can be slow, fail or repeat
themselves when you ask them to.

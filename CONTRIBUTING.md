# Contributing

How we work on Haulboard: setup, branches, pull requests, reviews, and the rules
for talking to other systems. Read [the architecture](docs/architecture.md) and
the [domain map](docs/domain-map.md) first.

## Set up

The [README](README.md#run-it) gets the app running. To change code you also want
the tests:

```bash
pnpm install
pnpm build:packages      # contracts, database client, mock carriers
pnpm lint
pnpm typecheck
pnpm test                # unit tests, no services needed
```

Integration tests need PostgreSQL, and use their own database:

```bash
docker compose up --detach postgres redis
docker compose exec postgres createdb -U haulboard haulboard_test
export TEST_REDIS_URL=redis://localhost:6470   # leave it out to skip the Redis tests
pnpm test:int
```

They start the mock carriers themselves. Run `pnpm build:packages` again after you
change a package or the Prisma schema.

## Branches

- `main` is what we would deploy. It changes only through a release pull request,
  which needs an approving review and a green `ci` check.
- `develop` is where work comes together. Branch from it, and merge back into it
  through a pull request. Nobody pushes to either branch directly, and nobody
  force-pushes them.
- Name a branch after its ticket: `feat/HB-123-short-description`. Other prefixes
  are `fix/`, `chore/`, `docs/` and `refactor/`.
- Keep a branch short, two days or so. If the work is bigger, split it: schema first,
  then the service, then the screens. Unfinished features go behind a flag in
  `feature_flags`.

Commits follow [Conventional Commits](https://www.conventionalcommits.org):
`feat(billing): add fuel surcharge`. The body says why, when that is not obvious.

### Keeping up with develop

```bash
git fetch origin
git rebase origin/develop
git push --force-with-lease      # your own branch only
```

When there is a conflict, find out what the other change was for before you choose
a side. If you cannot tell, ask its author. Two migrations never conflict in git,
but they can in the database: check that yours still applies after theirs.

## Pull requests

A reviewer should be able to understand a pull request in one sitting. Aim for
fewer than 400 changed lines, without generated files.

The description says what changes, why, how to test it, and what you are unsure
about. For a screen, add a picture. For a query on a large table, add the plan.

### Definition of done

- [ ] It does what the ticket asks, and you have used it, not only tested it.
- [ ] Tests cover the behaviour, including the way it fails. They would fail
      without the change.
- [ ] Every new query on customer data uses `scopeToTenant`, and a test proves that
      a second customer gets a 404.
- [ ] Errors reach the user as a sentence they can act on.
- [ ] Lists have a page size with an upper limit.
- [ ] Migrations follow [ADR 0007](docs/adr/0007-prisma-and-migrations.md).
- [ ] Docs, `.env.example` and Compose match the change.
- [ ] CI is green. If a test fails and you believe it has nothing to do with you,
      find out why before you run it again.

## Reviews

Every change is read by someone who did not write it. If you change another
domain, its owner reviews it too: see [CODEOWNERS](.github/CODEOWNERS).

**As a reviewer**

1. Read the ticket and the description, then the tests, then the code.
2. Ask in this order: does it do the right thing, what happens when it fails, who
   can reach this data, what happens with a hundred times the rows, will the next
   person understand it. Style comes last, and mostly belongs to the tools.
3. Say what is wrong, when it would matter, and what you suggest. Start small
   things with `nit:`. The author may ignore those.
4. Answer within a working day. Approve when the change makes the code better, even
   if you would have written it differently.

**As an author**

- Answer every comment, with a commit or with a reason.
- Add new commits while the review is going on, so that the reviewer can see what
  changed.
- If you go back and forth more than twice, talk, and write down the result.

## Calling other systems

Carriers, customer endpoints, payment and messages: they will be slow, wrong or
gone, usually on a Friday.

1. **Always set a timeout.** The default is 5 seconds. Without one, a slow carrier uses up
   our connections and jobs, and takes us down with it.
2. **Never call out inside a database transaction.** Save, commit, then call from a
   job.
3. **Retry only what is safe to repeat.** Reads are. Writes are when they carry an
   idempotency key, or when you check first whether the last try worked.
4. **Back off, with jitter.** Wait longer after each failure, respect `Retry-After`,
   and stop after a set number of tries.
5. **Stop calling a carrier that keeps failing.** The shared client in
   `modules/carriers` has a circuit breaker. Use the client and do not go around it.
6. **Tell different failures apart.** "Try again later", "this will never work" and "we do
   not know whether it worked" need different answers. A timeout on a write is the third.
7. **Decide what the user sees meanwhile.** Quotes from two carriers with a note
   about the third are better than an error.
8. **Log the call, not the secret.** Operation, duration, outcome and correlation id.

## Receiving calls from other systems

Carrier webhooks and the public API are open to the internet.

1. **Verify first.** Check the signature over the raw body, with a constant-time
   comparison, before you parse anything. Refuse signatures that are too old. When the
   signature has no time in it, rule 3 is the only protection against a replay.
2. **Store, answer, then work.** Save the receipt, answer 2xx, and process it in a job.
   Senders give up after a few seconds and send the same thing again.
3. **Expect everything twice.** Give each event a key that stays the same when it is sent
   again, and let a unique constraint decide.
4. **Expect the wrong order.** Compare the time when it happened, not the time when we
   heard about it. See [the state machine](docs/shipment-state-machine.md).
5. **Do not trust the content.** Validate it, limit its size, and ignore fields you do not
   know without failing.
6. **Keep the original.** With the raw receipt we can process an event again after we
   fix a bug.
7. **Answer honestly.** 2xx means "we have it", also when we have no use for it. A 4xx
   means that the request itself is wrong, and a 5xx asks for another try. Some senders,
   our carriers among them, try again after a 4xx as well, so refusing has to be cheap.

## Jobs and events

- A job can run twice. Make the second run harmless, usually with
  `EventConsumers.once()`.
- Publish events with `OutboxService`, in the transaction that makes the change.
- Put ids in a job, not whole records. The record may change before the job runs.
- A job that gives up must end up somewhere a person will look.

## Getting help

Ask in the pull request or the issue, so that the answer is there for the next
person. Say what you expected, what happened, and what you have tried.

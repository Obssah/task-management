# Task management

Notion-style task management for [COMPANY]. The full specification is [SPEC.md](SPEC.md);
choices the spec left open are in [DECISIONS.md](DECISIONS.md); progress is in
[PHASE_REPORT.md](PHASE_REPORT.md). **What's next, who owns what, and how we work together:
[WORKPLAN.md](WORKPLAN.md).**

## Architecture

Three long-running Node processes from one repository (SPEC.md, Tech stack):

| Process  | Entry                | Port | Job                                                      |
| -------- | -------------------- | ---- | -------------------------------------------------------- |
| web      | Next.js (`src/app`)  | 3000 | Pages, server actions, API                               |
| realtime | `server/realtime.ts` | 3001 | Socket.IO gateway (Redis adapter), token-authenticated   |
| worker   | `server/worker.ts`   | 3002 | Outbox relay, BullMQ scheduled jobs (audit retention, …) |

PostgreSQL (Prisma) and Redis back all three. Every state change writes an audit entry and an
outbox row in one transaction (`src/server/audit.ts`); the worker relays the outbox to Redis and
the realtime gateway delivers it to the right users.

```
src/lib/domain/     workflow, timer, tracking precedence, due dates (pure, unit-tested)
src/lib/auth/       the one policy module + the entry-point registry
src/server/         audit/outbox, realtime gateway, outbox relay
src/components/     design system (ui/), app shell, task views
src/app/            routes; (app)/ is the signed-in shell
prisma/             schema, migrations, seed
tests/              unit, integration (needs Postgres + Redis), e2e (Playwright + axe)
```

## Run locally

Requirements: Node 22, pnpm 10, Docker (or local PostgreSQL 16 and Redis 7).

```bash
cp .env.example .env
docker compose up -d postgres redis
pnpm install
pnpm db:deploy && pnpm db:seed
```

Then, in three terminals:

```bash
pnpm dev
```

```bash
pnpm dev:realtime
```

```bash
pnpm dev:worker
```

Open http://localhost:3000 and sign in with a demo account (password `demo-password-123`):

| Email                  | Org role    | Notes                                        |
| ---------------------- | ----------- | -------------------------------------------- |
| `superadmin@demo.test` | Super Admin | Manages the restricted Management workspace  |
| `admin@demo.test`      | Admin       | Not a member of Management, so cannot see it |
| `manager@demo.test`    | Member      | Manages Product; member of Management        |
| `member@demo.test`     | Member      | Product and Operations                       |
| `viewer@demo.test`     | Member      | Viewer in Product                            |
| `guest@demo.test`      | Guest       | Sees only the shared Mobile project          |

`pnpm db:seed --reset` restores the demo data. The demo seed refuses to run in production.
`pnpm db:seed:scale`, run after the demo seed on a separate database, adds 500 people and
100,000 tasks for the load test (`scripts/load-test.mjs`, see `docs/operations.md`).

To run the production images exactly as they deploy:

```bash
docker compose --profile app up --build
```

## Environment variables

| Name                                                                    | Used by       | Notes                                                              |
| ----------------------------------------------------------------------- | ------------- | ------------------------------------------------------------------ |
| `DATABASE_URL`                                                          | web, worker   | PostgreSQL connection string                                       |
| `REDIS_URL`                                                             | all           |                                                                    |
| `REALTIME_SECRET`                                                       | web, realtime | Signs realtime connection tokens. Secret.                          |
| `BETTER_AUTH_SECRET`                                                    | web           | Signs session cookies. 32+ random bytes. Secret.                   |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`                              | web           | Optional Google sign-in                                            |
| `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET`, `MICROSOFT_TENANT_ID` | web           | Optional Microsoft sign-in                                         |
| `AUTH_RATE_LIMIT`                                                       | web           | `off` only for the end-to-end suite                                |
| `KPI_CACHE_SECONDS`                                                     | web, worker   | Dashboard cache in Redis, default 60; `0` turns it off             |
| `INTEGRATION_SECRET`                                                    | web, worker   | Encrypts webhook and chat URLs at rest. 32+ bytes. Secret.         |
| `FEATURE_FLAGS`                                                         | web, worker   | Release 2 features offered: comma list or `*`; Admins turn each on |
| `APP_URL`                                                               | web, realtime | Public URL: auth, invitation links, allowed origin                 |
| `REALTIME_PORT`                                                         | realtime      | Default 3001                                                       |
| `NEXT_PUBLIC_REALTIME_URL`                                              | web (browser) | Where browsers connect for realtime                                |
| `WORKER_HEALTH_PORT`                                                    | worker        | Default 3002                                                       |

Secrets come from the environment only. Never commit `.env`.

## Checks (the same ones CI runs)

```bash
pnpm lint --max-warnings 0 && pnpm format:check && pnpm typecheck
```

```bash
pnpm vitest run --coverage
```

```bash
pnpm test:integration
```

```bash
pnpm build && pnpm test:e2e
```

Speed budgets need a running server and a signed-in session:

```bash
APP_URL=http://localhost:3200 PORT=3200 pnpm start &
```

```bash
PERF_BASE_URL=http://localhost:3200 node scripts/perf-prep.mjs && node scripts/check-js-budget.mjs
```

```bash
pnpm exec lhci autorun && LHCI_SET=public pnpm exec lhci autorun
```

## Integrations (Release 2, behind feature flags)

All off until the server offers them (`FEATURE_FLAGS`) and an Admin turns them on in
Admin → Integrations; workspaces can differ. Each acts with one person's access at the time
it runs, and never reaches a Restricted workspace the Super Admin hasn't opened to it.

- **REST API**: personal tokens in Settings → Developer; reference at `/developers`, OpenAPI at
  `/api/v1/openapi.json`.
- **Webhooks, Slack and Teams**: workspace settings → Integrations and automations. Signed,
  retried for about a day, delivered by the worker.
- **Automations**: rules in the same place; chains stop at three steps.
- **Calendar feed**: a private ICS link in Settings → Developer.
- **Imports**: CSV, Notion CSV and Trello JSON from a project's Import button.

## CI/CD

See SPEC.md §13 and [docs/operations.md](docs/operations.md).

- `.github/workflows/ci.yml`: every pull request and push to `main`: lint, format, typecheck,
  unit tests with coverage floor, entry-point policy check, migrations from empty, schema
  drift, destructive-migration gate, integration tests, production build, end-to-end and
  accessibility tests, speed budgets (Lighthouse + JS size), dependency audit, secret scan,
  licence check, four container images (SBOM, provenance, vulnerability scan). On `main` the
  images are pushed to GHCR and staging is deployed.
- `.github/workflows/deploy.yml`: staging after every green `main`; production from a
  `vX.Y.Z` tag with manual approval.
- `.github/workflows/nightly.yml`: nightly full suite; weekly backup-restore test.
- `.github/workflows/codeql.yml`, `release-notes.yml`, `renovate.json`.

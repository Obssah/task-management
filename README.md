# Task management

Notion-style task management for [COMPANY]. The full specification is [SPEC.md](SPEC.md);
choices the spec left open are in [DECISIONS.md](DECISIONS.md); progress is in
[PHASE_REPORT.md](PHASE_REPORT.md).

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

Open http://localhost:3000. The component gallery is at `/gallery`.

To run the production images exactly as they deploy:

```bash
docker compose --profile app up --build
```

## Environment variables

| Name                       | Used by         | Notes                                     |
| -------------------------- | --------------- | ----------------------------------------- |
| `DATABASE_URL`             | web, worker     | PostgreSQL connection string              |
| `REDIS_URL`                | all             |                                           |
| `REALTIME_SECRET`          | web, realtime   | Signs realtime connection tokens. Secret. |
| `APP_URL`                  | realtime, smoke | Allowed origin for realtime connections   |
| `REALTIME_PORT`            | realtime        | Default 3001                              |
| `NEXT_PUBLIC_REALTIME_URL` | web (browser)   | Where browsers connect for realtime       |
| `WORKER_HEALTH_PORT`       | worker          | Default 3002                              |
| `AUDIT_RETENTION_DAYS`     | worker          | Default 3650                              |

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

```bash
CHROME_PATH=/path/to/chrome pnpm exec lhci autorun
```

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

# Operations

## Pipeline at a glance

```
pull request ──► CI (all checks) ──► review ──► merge to main
                                               │
                         CI on main ──► images pushed (ghcr.io/…:<sha>) ──► staging deploy
                                               │
                         tag vX.Y.Z ──► approval (production environment) ──► production deploy
```

## One-time GitHub setup

1. Settings → Branches → add a ruleset for `main`: require a pull request, 1 approval, review
   from code owners, status checks `Lint, format, typecheck`, `Unit tests and policy coverage`,
   `Migrations and integration tests`, `End-to-end and accessibility`, `Speed budgets`,
   `Security checks`, `Container images`, `analyze`; require branches up to date; block force
   pushes; squash merge only.
2. Settings → Environments: create `staging` and `production`. On `production` add required
   reviewers and restrict deployments to tags `v*.*.*`. Add `restore-test`.
3. Per environment, set variables `DEPLOY_TARGET`, `APP_URL`, `REALTIME_URL`, and secrets for
   the host (prefer OIDC federation over long-lived keys).
4. Install the Renovate GitHub App (or enable Dependabot).
5. Create the label `approved-destructive-migration`.

## Deploy procedure (automated)

1. Production only: database backup, id recorded in the deploy log.
2. `migrate` image runs `prisma migrate deploy` as a one-off job.
3. Rolling rollout of `web`, `realtime`, `worker` at the same SHA; traffic only after health
   checks pass. Realtime drains on SIGTERM; worker stops taking jobs and finishes running ones.
4. `scripts/smoke.mjs` against the environment.
5. Any failure: `scripts/deploy/rollback.sh` redeploys the previous SHA. Migrations are
   expand-then-contract, so the previous images run against the new schema.

## First Super Admin

A new installation has no accounts, and the demo seed refuses to run in production. After the
first deploy's migrations, run the bootstrap once. It creates the organisation and invites its
first Super Admin, and prints the invitation link (single use, valid 7 days); the person opens
it and sets their own password. It refuses to run if any organisation already exists.

With the images (they have no npm or pnpm; use the `migrate` image, which has the code and
`tsx`, with the same `DATABASE_URL` and `APP_URL` as `web`):

```bash
docker compose --profile app run --rm migrate node_modules/.bin/tsx server/bootstrap.ts \
  --org "Company name" --timezone Africa/Addis_Ababa --email you@company.com --name "Your Name"
```

From a checkout: `pnpm bootstrap --org … --timezone … --email … --name …`. The link is a
credential: run the command in a terminal, not in a CI job whose log others can read. If the
link expires unused, the organisation exists already, so the bootstrap won't run again: ask the
server lead to issue a new invitation for that email.

## Manual rollback

Redeploy the previous tag: re-run the Deploy workflow for that tag from the Actions tab.

## Releases

```bash
git tag v1.0.0 && git push origin v1.0.0
```

Release notes are generated from commit titles (Conventional Commits) and list migrations.

## Backups and restore

- **Backup**: `scripts/deploy/backup.sh` runs before every production deploy (and on the host's
  schedule). It writes a compressed `pg_dump` and a manifest (checksum, migration level, row
  counts), then hands both to the host adapter's `upload_backup`
  (`scripts/deploy/targets/$DEPLOY_TARGET.sh`, written with the hosting choice).
- **Restore test**: weekly, the `Nightly` workflow runs `scripts/deploy/restore-test.sh`. It
  fetches the latest backup, restores it into a new throwaway database, applies migrations,
  compares row counts with the manifest, checks the audit log still refuses edits, and drops
  the copy. With `RESTORE_SMOKE=1` and a build it also starts the app on the copy and runs the
  signed-in smoke tests. Until a host exists the job rehearses on a seed-scale database. A
  failed restore is a release blocker.
- **Real restore** (incident): run `restore-test.sh` first to prove the backup, then restore the
  same file into the production server with `pg_restore --clean --if-exists --no-owner` during a
  maintenance window, run migrations, and run `scripts/smoke.mjs` with the smoke account.

Local rehearsal:

```bash
DATABASE_URL=postgresql://app:app@localhost:5432/taskmgmt scripts/deploy/backup.sh
```

```bash
RESTORE_ADMIN_URL=postgresql://app:app@localhost:5432/postgres RESTORE_SMOKE=1 SMOKE_EMAIL=admin@demo.test SMOKE_PASSWORD=demo-password-123 scripts/deploy/restore-test.sh
```

## Load test

Nightly CI seeds 500 people and 100,000 tasks (`pnpm db:seed:scale`) and runs
`scripts/load-test.mjs` against the production build: 10 requests a second for 90 s, p95 under
300 ms for reads and 500 ms for writes. Locally, against `pnpm start` on a database with the
demo and scale seeds:

```bash
LOAD_BASE_URL=http://localhost:3200 node scripts/load-test.mjs
```

One web process is at the edge at twice the modelled peak; run at least two web instances in
production (D53).

## Production configuration checks

When `APP_URL` is HTTPS, the web, realtime and worker processes refuse to start if a secret is
missing, shorter than 32 characters or a placeholder, or if `AUTH_RATE_LIMIT=off` is set
(`src/server/env-check.ts`). Set `REDIS_URL` for the web process too: it holds the per-person
rate limits.

## Attendance (SPEC.md §15)

Off until an Admin switches the `attendance` feature on (it must also be listed in
`FEATURE_FLAGS`). It needs HTTPS: phones refuse the camera, location and passkeys without it.

- **Passkeys are tied to the site address.** They are made for the host in `APP_URL`. If
  that host changes, every registered phone stops working and each person registers again,
  so settle the address before people enrol.
- **Entrance screen.** Under Admin settings, Attendance, an Admin adds the office (pin and
  radius), then adds an entrance screen and gets a link that is shown once. Open it on the device at the entrance and leave it on. The
  code changes every 30 seconds, so the device needs the network; its own clock does not
  matter. Turn off its sleep and screen lock. The same page says whether each screen is
  showing codes or has gone silent. A lost or replaced device: remove the screen and add a
  new one.
- **Rules** (grace period, longest lunch, location accuracy, closing forgotten days, photo
  retention) are on that page too. A change counts from the next punch on.
- **Server clock.** Punch times come from the server only. Keep the hosts on NTP.
- **Worker.** The `attendance` job runs every five minutes: clock-in reminders, closing days
  with no clock out, marking absences, deleting expired photos. If the worker is down for
  more than three days, absences for the missed days are not filled in afterwards; managers
  record those days as corrections.
- **Photos** are stored in the database (`attendance_photos`) and deleted after the
  organisation's retention period (90 days by default). They are in the backups until those
  rotate out.
- **Records cannot be edited.** A database trigger refuses deleting a punch, or changing who
  made it, when, where or which punch it is, including from a database console. Fix a wrong
  punch with a correction in the app.

## Key rotation

- `REALTIME_SECRET`, without dropping live updates. The web app signs a 5-minute token with
  it; the realtime gateway checks the token when a browser connects. Change it in three steps:
  1. **Realtime**: set `REALTIME_SECRET` to the new value and `REALTIME_SECRET_PREVIOUS` to the
     current one; redeploy realtime. It now accepts tokens signed with either (and logs a
     warning while it does). Web still signs with the old value, which is accepted.
  2. **Web**: set `REALTIME_SECRET` to the new value; redeploy web. New tokens use it.
  3. **Realtime**, at least 5 minutes after step 2 finished (the old tokens have expired):
     remove `REALTIME_SECRET_PREVIOUS`; redeploy realtime. Connected browsers stay connected;
     the token is only checked when a connection opens.

  If the old value leaked, skip waiting in step 3: anyone holding it can connect until it is
  removed. A deployed realtime refuses to start if `REALTIME_SECRET_PREVIOUS` is short, a
  placeholder or the same as `REALTIME_SECRET`.

- Database and Redis credentials: rotate in the host's secret store, then redeploy.

## Incident response

1. Roll back first (see above), investigate second.
2. Check health endpoints: `/api/health` (web), `:3001/health` (realtime), `:3002/health` (worker).
3. Record the incident and the fix in the repository's issues.

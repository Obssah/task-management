# Work plan

What's next, who owns it, and how two people work in this repository without stepping on each
other. Keep this file current: update a task's row in the same pull request that changes its
status.

- **Obssah**: product owner; UI/UX, screens, accessibility, copy; repository admin; approves
  production releases.
- **Server lead** (collaborator): hosting, deploys, databases, the three Node processes, CI/CD,
  operations.

## Where things stand

Phases 0–8 are complete and tested (see [PHASE_REPORT.md](PHASE_REPORT.md)). Nothing is deployed
yet. The next goal is **launch: v1.0.0 in production**. Phase 9 (AI assistant, formula fields,
timeline arrows, polish) comes after launch (DECISIONS D66).

## Who owns which files

Each person changes their own lane freely. Shared files need a heads-up (a comment on the task or
a draft PR) before editing, and the other person reviews the PR.

| Lane       | Owner       | Paths                                                                                                                                                                                                                          |
| ---------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Server     | Server lead | `server/`, `src/server/`, `src/app/api/`, `prisma/` (schema, migrations, seeds), `scripts/`, `.github/workflows/`, `Dockerfile*`, `docker-compose.yml`, `docs/operations.md`, `.env.example`, `src/proxy.ts`, `src/lib/csp.ts` |
| UI         | Obssah      | `src/app/**/page.tsx` and screen components, `src/components/`, `src/app/globals.css`, `public/`, `tests/e2e/`, `SPEC.md`                                                                                                      |
| **Shared** | both        | `src/lib/auth/` (policy and entry-point registry), `src/lib/domain/`, `src/app/**/actions.ts`, `package.json` + `pnpm-lock.yaml`, `DECISIONS.md`, `PHASE_REPORT.md`, `README.md`, `.github/CODEOWNERS`, this file              |

A feature that crosses lanes is split into two tasks: the server lead lands the service, query or
migration first, then Obssah builds the screen on top. Server actions (`actions.ts`) stay thin:
they only call services in `src/server/`.

## How we work together

1. **Claim before you start.** Put your name and `doing` on the task's row below, push that to
   `main` (or open a draft PR with it). If a task isn't listed, add a row first.
2. **One branch per task, short-lived.** Name it `server/<task-id>-<short-name>` or
   `ui/<task-id>-<short-name>` (for example `server/L5-host-adapter`). Aim to merge within 2–3 days;
   rebase on `main` every day (`git pull --rebase origin main`).
3. **Pull requests into `main`**, squash-merged, CI green. The other person reviews anything that
   touches a shared file or the database schema.
4. **Migrations** (server lead creates them; ask first if you need one):
   - one migration per PR; never edit a migration that is already on `main`;
   - if `main` gained a migration while your branch was open, rebase, delete your migration folder,
     run `pnpm db:migrate` again so yours gets a newer timestamp, and commit that;
   - expand, then contract: add columns and tables first, remove old ones in a later release
     (the CI destructive-migration gate enforces this);
   - never run `prisma migrate reset`.
5. **Lockfile conflicts**: take `main`'s `pnpm-lock.yaml`, run `pnpm install`, commit the result.
6. **DECISIONS.md**: take the next free number when your PR merges, not when you start; if both
   PRs used the same number, the second to merge renumbers.
7. **Definition of done** for any task: the checks in the README's "Checks" section pass, docs
   touched by the change are updated, and this file's row says `done`.
8. **Secrets** live only in GitHub environments and the host's secret store, never in the
   repository, chat or issues. Never commit `.env` or `dump.rdb`.

## Launch track (v1.0.0)

Status: `todo` · `doing (name)` · `blocked (why)` · `done`.

| ID  | Task                                                                                                                                                                                                                                                                                         | Owner       | Status        | Depends on |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- | ------------- | ---------- |
| L1  | **Choose hosting** for web, realtime, worker, Postgres 16, Redis 7. Server lead recommends, Obssah decides; record it in DECISIONS.md.                                                                                                                                                       | both        | todo          | –          |
| L2  | **One-time GitHub setup** (docs/operations.md, "One-time GitHub setup"): ruleset on `main`, environments `staging` / `production` / `restore-test`, Actions write permission for GHCR, label `approved-destructive-migration`. Add the server lead to `.github/CODEOWNERS` for server paths. | Obssah      | todo          | –          |
| L3  | **First CI run on GitHub green**: check the Actions tab and fix anything that only fails on GitHub's runners.                                                                                                                                                                                | Server lead | doing (obssa) | –          |
| L4  | **Provision** managed Postgres 16 (daily backups and point-in-time recovery) and Redis 7 for staging and production.                                                                                                                                                                         | Server lead | todo          | L1         |
| L5  | **Host adapter**: implement `scripts/deploy/{rollout,rollback,migrate,backup,restore-test}.sh` for the chosen host (they exit with an error until then); set `DEPLOY_TARGET`.                                                                                                                | Server lead | todo          | L1, L4     |
| L6  | **Environment secrets and variables**: `DATABASE_URL`, `REDIS_URL`, `BETTER_AUTH_SECRET`, `REALTIME_SECRET`, `INTEGRATION_SECRET` (each 32+ random bytes, different per environment), `APP_URL`, `REALTIME_URL`, `NEXT_PUBLIC_REALTIME_URL`, optional SSO client ids.                        | Server lead | todo          | L2, L4     |
| L7  | **Production bootstrap**: a one-off command that creates the organisation and the first Super Admin (the demo seed refuses to run in production, so there is no way in yet). Document it in docs/operations.md.                                                                              | Server lead | done          | –          |
| L8  | **Email provider**: implement the `Mailer` interface in `src/server/mailer.ts` (D13) for the chosen provider; SPF, DKIM and DMARC on the sending domain. Obssah reviews the email texts.                                                                                                     | Server lead | todo          | L1         |
| L9  | **Push notifications**: generate VAPID keys (`npx web-push generate-vapid-keys`), set `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`.                                                                                                                                              | Server lead | todo          | L6         |
| L10 | **Secret rotation without downtime**: realtime accepts the old and new `REALTIME_SECRET` during a change (docs/operations.md, "Key rotation", says this is still to do).                                                                                                                     | Server lead | done          | –          |
| L11 | **Error tracking, uptime checks and alerts** for the three health endpoints; record the choice in DECISIONS.md.                                                                                                                                                                              | Server lead | todo          | L1         |
| L12 | **Staging deploy**, smoke test, and a rehearsed rollback (SPEC.md §13.4). Run at least two web instances (D53).                                                                                                                                                                              | Server lead | todo          | L5, L6, L7 |
| L13 | **Manual screen-reader pass** (VoiceOver and NVDA) on staging, and fixes.                                                                                                                                                                                                                    | Obssah      | todo          | L12        |
| L14 | **Release v1.0.0**: tag `v1.0.0`; Obssah approves the production deployment; server lead watches the rollout and runs the smoke test.                                                                                                                                                        | both        | todo          | L8–L13     |

## After launch: phase 9

| ID   | Task                                                                                                                                                                     | Owner       | Status | Depends on |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------- | ------ | ---------- |
| P9.1 | **Page My Tasks**, server side: cursor paging like large projects (D51).                                                                                                 | Server lead | todo   | L14        |
| P9.2 | **Page My Tasks**, screen: load more and keep the list fast.                                                                                                             | Obssah      | todo   | P9.1       |
| P9.3 | **Formula fields**, engine: storage, evaluation, recalculation when inputs change.                                                                                       | Server lead | todo   | L14        |
| P9.4 | **Formula fields**, editor and display.                                                                                                                                  | Obssah      | todo   | P9.3       |
| P9.5 | **Timeline dependency arrows**.                                                                                                                                          | Obssah      | todo   | L14        |
| P9.6 | **AI assistant**: decide together first (provider, what data it may read, and that it only sees what the person can see); record in DECISIONS.md, then split into tasks. | both        | todo   | L14        |
| P9.7 | **Polish**: sign-in total blocking time (226 ms against the 200 ms warning line), and the issues collected after launch.                                                 | Obssah      | todo   | L14        |

## After launch: attendance (SPEC.md §15)

Behind the `attendance` feature flag, off by default. A0 must be agreed before A1 starts.

| ID  | Task                                                                                                                                                               | Owner       | Status        | Depends on |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------- | ------------- | ---------- |
| A0  | **Specification**: SPEC.md §15, D76–D79, these rows. Obssah reviews (SPEC.md is his).                                                                              | both        | doing (obssa) | –          |
| A1  | **Punches**, server side: schema and migration, rules in `src/lib/domain/attendance.ts`, offices, entrance-code screen API, punch with entrance code and location. | Server lead | doing (obssa) | A0         |
| A2  | **Identity**, server side: attendance phones (passkeys, approval) and punch photos.                                                                                | Server lead | doing (obssa) | A1         |
| A3  | **Corrections, field permits, review list, live board**, server side.                                                                                              | Server lead | doing (obssa) | A2         |
| A4  | **Jobs, notifications, monthly export**: reminders, closing forgotten days, absences, photo retention.                                                             | Server lead | doing (obssa) | A3         |
| A5  | **Employee screens**: punch page, today, monthly record, requests, attendance phone, first-use notice.                                                             | Obssah      | todo          | A2         |
| A6  | **Manager screens**: live board, review list, approvals, field permits.                                                                                            | Obssah      | todo          | A3         |
| A7  | **Admin section and entrance screen**: office pin and radius, rules, screens, export; `/display/[token]`.                                                          | Obssah      | todo          | A1, A4     |

## Useful links

- Setup, environment variables and checks: [README.md](README.md)
- Deploy, rollback, backups, key rotation, incidents: [docs/operations.md](docs/operations.md)
- Why things are the way they are: [DECISIONS.md](DECISIONS.md)
- What each phase built: [PHASE_REPORT.md](PHASE_REPORT.md)

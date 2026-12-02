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

## Manual rollback

Redeploy the previous tag: re-run the Deploy workflow for that tag from the Actions tab.

## Releases

```bash
git tag v1.0.0 && git push origin v1.0.0
```

Release notes are generated from commit titles (Conventional Commits) and list migrations.

## Backups and restore

Weekly, the `Nightly` workflow restores the latest production backup into an isolated
environment, runs migrations and smoke tests, then destroys it. A failed restore is a release
blocker. Implemented in `scripts/deploy/restore-test.sh` once the host is chosen.

## Key rotation

- `REALTIME_SECRET`: set the new value on realtime first (accepting old and new is a phase 1
  task), then web; tokens live 5 minutes.
- Database and Redis credentials: rotate in the host's secret store, then redeploy.

## Incident response

1. Roll back first (see above), investigate second.
2. Check health endpoints: `/api/health` (web), `:3001/health` (realtime), `:3002/health` (worker).
3. Record the incident and the fix in the repository's issues.

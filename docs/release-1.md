# Release 1 checks

SPEC.md closes Release 1 with a security review, an accessibility check, a load test at seed
scale, a backup restore and a production deploy of tag v1.0.0 through the pipeline. This is
the record of the first four. The deploy waits for the hosting choice and the GitHub
repository (see "Still open").

## 1. Security review

The review followed the OWASP Top 10 (2021). Each finding was fixed in this release unless
the last column says otherwise.

| Area                                  | What was checked                                                                                                                                                                                                                                                                                       | Result                                                                                                                                                                                                            |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A01 Access control                    | One policy module (`can()`); every route and action is listed in `entry-points.ts` and a unit test fails if one is missing; list and search queries filter by access in SQL; every GET route checks the session and returns 404 for what the person can't see; permission matrix and per-surface tests | OK                                                                                                                                                                                                                |
| A02 Cryptographic failures            | Argon2id passwords; database sessions; secure cookies over HTTPS; realtime tokens HMAC-signed for 5 minutes                                                                                                                                                                                            | **Fixed**: no HSTS header; added when served over HTTPS. **Fixed**: nothing stopped a deployed service from starting with a placeholder secret; it now refuses to start                                           |
| A03 Injection                         | No `$queryRawUnsafe`/`$executeRawUnsafe` anywhere; raw SQL uses tagged templates (parameters). Rich text is sanitised on save (unknown nodes and marks dropped, links limited to http(s) and mailto) and rendered as React elements, never as HTML. No `dangerouslySetInnerHTML`                       | **Fixed**: no Content-Security-Policy; now a per-request nonce policy, so even injected markup can't run script                                                                                                   |
| A03 CSV / formula injection           | Audit log and timesheet exports                                                                                                                                                                                                                                                                        | OK: cells starting with = + - @ tab or CR are quoted as text; now covered by a test                                                                                                                               |
| A04 Insecure design / abuse           | Sign-in, password reset and 2FA: Better Auth limits plus account lockout                                                                                                                                                                                                                               | **Fixed**: exports, search and push subscription changes had no limit; now per-person limits in Redis                                                                                                             |
| A05 Misconfiguration                  | Headers: nosniff, Referrer-Policy, X-Frame-Options DENY, Permissions-Policy, no X-Powered-By; production errors don't leak stack traces                                                                                                                                                                | **Fixed**: CSP, HSTS, COOP added; deployed start-up checks                                                                                                                                                        |
| A06 Vulnerable components             | `pnpm audit --prod --audit-level high` in CI; licence allow-list; CodeQL                                                                                                                                                                                                                               | OK: no known vulnerabilities. **Added**: Dependabot weekly updates for npm and GitHub Actions                                                                                                                     |
| A07 Identification and authentication | Invite-only, allowed email domains, lockout, 2FA (required by role), session revocation ("sign out everywhere"), no cookie cache so revocation is immediate                                                                                                                                            | OK                                                                                                                                                                                                                |
| A08 Integrity                         | Migrations checked for destructive statements in CI; images built once and promoted; audit log append-only by a database trigger, checked again after a restore                                                                                                                                        | OK                                                                                                                                                                                                                |
| A09 Logging and monitoring            | Every change, sign-in, export and settings change is in the audit log with IP and device; purges are logged                                                                                                                                                                                            | OK                                                                                                                                                                                                                |
| A10 SSRF                              | The only outbound requests to addresses people supply are Web Push deliveries, to the endpoint the browser registered                                                                                                                                                                                  | **Fixed**: any HTTPS URL was accepted, so a signed-in person could make the worker POST to an internal address. Endpoints are now limited to the browser vendors' push services, on save and again before sending |
| CSRF                                  | Server actions check Origin (Next.js); Better Auth checks trusted origins; GET routes change nothing except audit rows for exports; session cookie SameSite=Lax                                                                                                                                        | **Hardened**: the push route also rejects cross-site Origins                                                                                                                                                      |
| Open redirects                        | `?next=` after sign-in accepts only same-site relative paths                                                                                                                                                                                                                                           | OK                                                                                                                                                                                                                |
| Secrets                               | `.env` is ignored; CI scans for secrets; `.env.example` holds placeholders only                                                                                                                                                                                                                        | OK                                                                                                                                                                                                                |

Tests added: `tests/integration/security.test.ts` (rate limits, CSP contents, CSV formulas,
start-up checks, push endpoints).

## 2. Accessibility check

Target: WCAG 2.1 AA with full keyboard use.

- **Automated**: axe runs on every main screen, signed in and signed out, light and dark, on
  desktop and phone (`tests/e2e/a11y.spec.ts`), and Lighthouse's accessibility score is part of
  the speed budget.
- **Keyboard walk-through** of the main flows, now a test (`tests/e2e/keyboard.spec.ts`):
  skip link and visible focus, opening and closing a task, New task, shortcuts list and
  switch, command palette.

Found and fixed:

| WCAG                          | Finding                                                                         | Fix                                                                                     |
| ----------------------------- | ------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| 2.4.1 Bypass blocks (A)       | No way to skip the sidebar and top bar                                          | "Skip to content" is the first Tab stop                                                 |
| 2.4.3 Focus order (A)         | Opening a task with Enter left focus on the row; the panel came after every row | Focus moves into the panel; Escape closes it and returns focus to the row               |
| 2.1.1 Keyboard (A)            | The New task button advertised "C" but the key did nothing                      | "C" opens New task in a project                                                         |
| 2.1.4 Character shortcuts (A) | Single-key shortcuts couldn't be turned off                                     | "?" lists shortcuts (also in the command palette) with a switch to turn single keys off |
| Spec UI/UX                    | "Shortcuts listed under ?" was missing                                          | Added                                                                                   |

Not automated, to repeat by hand before each major release: a screen-reader pass (VoiceOver
on Safari, NVDA on Firefox) over sign-in, My Tasks, a task, the board and the timesheet.

## 3. Load test at seed scale

`pnpm db:seed:scale` tops the demo organization up to 500 people and 100,000 tasks (50
projects of 2,000; a tenth are subtasks), with assignees, 50,000 comments and 100,000 audit
entries. `scripts/load-test.mjs` then sends 10 requests a second for 90 s against a
production build (the modelled peak: a fifth of the people active, one request each every ten
seconds), over 15 targets.

First run (one web process; requests always in flight, before fixes): the project page took
3.2 s, its board 2.8 s and Needs attention 8.7 s. Fixes (D51, D52): paging large projects,
per-column board limits, indexed and capped Needs attention, and faster working-day counting.

Result at the modelled peak, one web process, final build (with the CSP and keyboard work):

| Target                      | Kind  | p50    | p95    | Budget |
| --------------------------- | ----- | ------ | ------ | ------ |
| My Tasks                    | read  | 97 ms  | 124 ms | 300 ms |
| My Tasks (member)           | read  | 182 ms | 236 ms | 300 ms |
| Project table (2,000 tasks) | read  | 187 ms | 255 ms | 300 ms |
| Project board               | read  | 116 ms | 161 ms | 300 ms |
| Task page                   | read  | 78 ms  | 126 ms | 300 ms |
| Inbox                       | read  | 32 ms  | 42 ms  | 300 ms |
| Needs attention             | read  | 135 ms | 152 ms | 300 ms |
| Dashboard                   | read  | 49 ms  | 67 ms  | 300 ms |
| Audit log                   | read  | 46 ms  | 55 ms  | 300 ms |
| Task history                | read  | 31 ms  | 43 ms  | 300 ms |
| Task activity               | read  | 28 ms  | 34 ms  | 300 ms |
| Search                      | read  | 131 ms | 156 ms | 300 ms |
| Create task                 | write | 43 ms  | 76 ms  | 500 ms |
| Edit a task field           | write | 27 ms  | 33 ms  | 500 ms |
| Comment                     | write | 30 ms  | 37 ms  | 500 ms |

An earlier run, before the CSP made every page render per request, had a worst read p95 of
177 ms; the final build's is 255 ms (the project table). Within budget, but it is the page to
watch as projects grow.

At twice the peak (20 requests a second) one process is at the edge: the member's My Tasks
and the task page reach 300 ms and 311 ms p95. Production therefore runs at least two web
instances (D53). The test runs nightly in CI.

## 4. Backup and restore

Rehearsed on the seed-scale database (500 people, 100,226 tasks, 100,658 audit entries):
`scripts/deploy/backup.sh` made a 30 MB dump with its manifest, and
`scripts/deploy/restore-test.sh` verified the checksum, restored into a new database,
applied migrations, matched every row count with the manifest, confirmed the audit log still
refuses edits, started the app on the copy and passed the signed-in smoke tests, then dropped
the copy. Total: 7 seconds. The weekly CI job runs the same rehearsal until a host exists,
then restores the latest production backup instead (D56).

## Still open

- **Production deploy of v1.0.0**: needs the hosting choice (container host, managed
  Postgres and Redis, object storage for backups) and the GitHub repository. Once chosen:
  write `scripts/deploy/targets/<host>.sh` (rollout, rollback, upload and fetch backups), set
  `DEPLOY_TARGET` and the environment secrets, push, and tag `v1.0.0`.
- Email provider (invitations, password reset, notification email) and VAPID keys for push.

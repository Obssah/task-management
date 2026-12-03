# Phase report

## Phase 8: integrations (complete; phase 9 after launch)

Decisions D66–D75. The owner chose to build phase 8 now and phase 9 after launch (D66).

### Built

- **Feature flags (D67)**: every Release 2 feature is off until the server offers it
  (`FEATURE_FLAGS`) and an Admin turns it on in Admin → Integrations; webhooks, automations,
  chat posts and imports can be overridden per workspace. Every change is audited.
- **Integrations act as a person (D68)**: a token's owner, a webhook's creator, a rule's
  owner, a calendar link's owner, with their access at the moment it runs. Restricted
  workspaces stay out of reach of every integration until the Super Admin opens one to that
  kind (Admin → Integrations), even for members.
- **REST API v1 (D69)**: personal tokens in Settings → Developer (read, or read and write;
  expiry; shown once, stored hashed), workspaces, statuses, projects, tasks (list with
  filters and cursor paging, read, create, update, trash), comments and time entries.
  Idempotency keys on writes, 600 requests a minute per token, invisible means 404, every
  change audited with source API. An OpenAPI 3.1 document and a `/developers` reference
  page generated from it.
- **Event stream (D70)**: public event names (`task.created`, `task.status_changed`,
  `comment.created`, …) written to the outbox in the same transaction as the audit entry.
- **Webhooks, Slack and Teams (D71)**: per workspace; signed (HMAC-SHA256), retried with
  backoff for about a day, turned off after three days of failures with the reason shown,
  HTTPS only and never to private addresses (checked at connect time, so DNS rebinding is
  refused). URLs and secrets encrypted at rest. Each delivery is built from what the creator
  can see when it is sent. Delivery log per hook, a test button and secret rotation.
- **Automations (D72)**: "when, if, then" rules with up to ten conditions and five actions
  (status, assignee, priority, due date, label, comment), run through the task services as
  the rule's owner; loops stop at three steps; 60 runs a minute per rule; each run logged.
- **Calendar feed (D73)**: a private ICS link for the person's assigned tasks with due dates,
  for Google Calendar, Outlook and Apple Calendar; reset or remove at any time.
- **Imports (D74, D75)**: CSV, Notion CSV and Trello JSON from a project's Import button:
  column, status and people mapping with a preview; the worker creates the tasks as the
  requester, resumable, quiet (no per-row notifications or webhooks), one "Import finished"
  notification.
- **Seed**: the demo organisation has every integration turned on.

### Exit criteria

- Unit: `automations.test.ts` (4, rule parsing and matching) and `imports.test.ts` (8: CSV,
  Notion, Trello, dates, priorities, ICS line folding).
- Integration: `api.test.ts` (13: scopes, flag off, Restricted opening, 404 parity, audit
  source, unknown fields, idempotency, versions and workflow, viewer 403, paging,
  revocation and deactivation); `webhooks.test.ts` (11: URL checks, signed delivery,
  backoff, auto-disable, private comments and removed creators skipped, Restricted chat
  opening, automations as owner with loop bound and demoted owner); `imports-calendar.test.ts`
  (6: permissions and re-validation, quiet import, workflow notes, resume, calendar
  visibility and Restricted, link reset/remove/flag/deactivation).
- End to end (`integrations.spec.ts`, 3): a token through the UI works against the API, is
  refused a write, and stops working when revoked; a CSV import completes through the real
  worker; workspace integrations and the generated docs. Developer settings, API docs,
  Admin → Integrations, workspace integrations and the import page pass axe in light and dark.

### Bugs found and fixed during the phase

- The organisation-level feature flag row allowed duplicates: Postgres treats NULL
  workspaces as distinct in a unique index. Fixed with `NULLS NOT DISTINCT` (D67).
- Importing a row mapped to Done failed: new tasks must start not started or active. It is
  now created and then moved through the workflow, with a note when the workflow refuses.
- Imports first sent a notification and a webhook event per row; bulk work is now quiet
  (D75).
- Axe found colour-only inline links and a code block that couldn't be scrolled by keyboard
  on the new screens; links are underlined and code blocks focusable.
- An orphaned production server from an earlier run was reused by the end-to-end suite
  (`reuseExistingServer` outside CI) and served an old build, which showed up as realtime
  and missing-page failures. Not a product bug; noted for local runs.

### Checks

Unit 224, integration 239 (+5 todo; new `api.test.ts`, `webhooks.test.ts`,
`imports-calendar.test.ts`), end-to-end 73 (desktop + phone; new `integrations.spec.ts`, axe
light and dark on the five new screens). Lint, format and typecheck clean. Migrations: no
drift; three new migrations add tables, a column and a unique index, with no destructive
statements. `pnpm audit --prod --audit-level high`: no known vulnerabilities. JS budget: 18
pages including the four new ones; heaviest 192.2 KB gzip of 200 KB (a project with a task
open, unchanged), developer settings 170.0 KB, import 172.0 KB, workspace integrations
173.5 KB, API docs 166.6 KB. Lighthouse passes signed in (17 pages, 5 runs each; median LCP
at most 0.96 s, single-run outliers of 2.5–3.5 s on a busy runner) and signed out, with one
total-blocking-time warning on sign-in (226 ms against the 200 ms warning line; the error
line is 400 ms). Load test on a freshly seeded scale database (500 people, 100,206 tasks), now
with three REST API targets (list, read, create with an idempotency key): all 20 targets within
budget, worst read p95 145 ms (search; budget 300), worst write p95 52 ms (budget 500); API
list 64 ms, read 26 ms, create 50 ms.

### Notes

- Slack and Teams use incoming-webhook URLs, not OAuth apps (D71); a calendar feed instead of
  two-way calendar sync (D73).
- Phase 9 (polish) waits until after launch (D66). Known follow-ups for it: paging My Tasks
  (phase 7 note), and the items in SPEC.md's build order.

### Still open

- From Release 1: production deploy (hosting choice and GitHub repository), email provider
  and VAPID keys, a manual screen-reader pass.
- `INTEGRATION_SECRET` must be set in each deployed environment's secrets before release.

## Phase 7: KPIs, dashboards, scorecards (complete)

Decisions D58–D65.

### Built

- **Status history (D58)**: a database trigger records every status change with its time and
  category; append-only; existing tasks backfilled from the audit log.
- **Dashboard (§9)**: every §9 measure with its definition, compared with the previous period:
  completion and on-time rate, cycle time with and without paused time, lead time, reopen
  rate, throughput, estimate accuracy, utilisation, overrun count and share, blocked time,
  workload, overdue ageing and engagement. Filters (period or custom range, workspace,
  project, person, priority, label) live in the URL and are checked against the scope.
  Charts: burnup, done per week, velocity, open work by status, overdue ageing, time by
  project, workload and a workload heatmap, each with a table view.
- **Scopes (D60)**: Organisation (Admin, restricted workspaces they are not in left out),
  Workspaces (Workspace Manager), Team (reporting manager), Me (everyone).
- **Snapshots (D59)**: hourly job closes days in the org timezone; closed periods read
  snapshots; later changes create marked adjustments, never silent rewrites.
- **Scorecards (D61)**: a six-month trend with its five components, hidden below the minimum
  sample, never ranked. Managers add context notes; the person sees their own card and the
  notes. Admin → Scorecards sets weights and the minimum sample (audited).
- **Exports and schedules (D62)**: CSV, XLSX and PDF built by the worker as audited jobs with
  the requester's access, owner-only links that expire after 7 days. Weekly or monthly
  scheduled reports arrive as a "Report ready" notification until an email provider exists.
- **Seed**: 16 weeks of completed work with status history, time and follow-ups for the
  Product team, a scorecard note, and the snapshot run so the dashboard has real history.

### Exit criteria

- Every §9 definition is a pure function with unit tests (`tests/unit/kpi.test.ts`, 17).
- Integration (`tests/integration/kpi.test.ts`, 13): the history trigger and its append-only
  rule, each scope, restricted work excluded from Admin reports but counted in a person's
  utilisation, corrections after a day is closed, scorecard visibility, notes and settings,
  exports built with the requester's access and downloadable only by them, schedules.
- End to end (`tests/e2e/reports.spec.ts`, 7): KPIs and definitions, URL filters, table view,
  restricted workspace absent for an Admin outside it, an export built and downloaded,
  manager scopes, a person's own scorecard (another person's is a 404) and a manager's note.
  The dashboard, scorecard and Admin → Scorecards pass axe in light and dark.

### Bugs found and fixed during the phase

- The inline theme script was blocked by the Content-Security-Policy on every page since the
  Release 1 hardening (D64).
- Charts on review: a zero change showed as a red "+0%" (now "No change"), tiles were one
  column on phones (now two), the heatmap overflowed narrow screens, week labels overlapped,
  and heatmap cells had an ARIA label on an element without a role (axe).
- **Load test with reports**: the first run failed every target, because an organisation
  dashboard at 100,000 tasks took the database for about 1.4 s and starved every other page.
  Fixed by merging its table scans, a 60-second shared cache keyed by exactly what the viewer
  may see, and counting the scorecard's peer median in the database (D65).
- **Inbox missed its LCP budget** (3.2 s against 2 s): the push-notification strip appears
  after hydration and had become the largest paint. Its text is now short enough that a
  server-rendered row is always the largest paint (about 0.65 s). Blocked notifications get
  the same short strip, linking to the full explanation in Settings.
- The seed first left some history follow-ups "missed", which put a reply popup over every
  page for Sara and broke unrelated end-to-end tests. They are now closed with their task, as
  the app does.
- **The unexplained integration flake from Release 1 is explained**: the urgent-email sweep
  covers every org and takes 200 rows at a time, and unread urgent notifications left by
  earlier runs pile up in the test database. Once the backlog passed 200, the test's own
  notification could miss the batch, and its exact counts also included other orgs' rows. The
  test now clears the older backlog first and checks only its own notification and mail; it
  then failed in no run (five full runs). Production is unaffected: the job runs every minute,
  so its backlog is never older than that.

### Checks

Unit 203, integration 208 (+5 todo; new `kpi.test.ts`, 14 tests; two full runs), end-to-end 70
(desktop + phone; new `reports.spec.ts`, axe light and dark on the dashboard, scorecard and
Admin → Scorecards). Lint, format and typecheck clean. Migrations: no drift; the one new
migration adds tables, two triggers and a backfill, with no destructive statements. `pnpm audit
--prod --audit-level high`: no known vulnerabilities. JS budget: 14 pages including
`/scorecard`; heaviest 192.1 KB gzip of 200 KB (a project with a task open, unchanged),
dashboard 172.7 KB, scorecard 170.9 KB. Lighthouse passes signed in (13 pages, 5 runs each)
and signed out with no warnings on the final run (earlier runs this phase had total-blocking-
time warnings of 206–248 ms against the 200 ms warning line). Load test on a freshly seeded
scale database (500 people, 100,000 tasks), now with two dashboard targets and the scorecard:
all 17 targets within budget, worst read p95 176 ms (the Admin dashboard; budget 300), worst
write p95 54 ms (budget 500).

### Notes

- `db:seed --reset` on a development database leaves the old status-history rows behind:
  the table is append-only and has no foreign key to tasks, so they stay, unreachable, once
  their tasks are deleted. Harmless (every report joins through tasks); production never
  resets.
- My Tasks renders every assigned task on one page. A freshly seeded scale database gives the member
  about 260 tasks, within budget (p95 149 ms), but each load-test run adds about 55 more, and
  on a scale database reused for several runs (685 tasks) the page grew to 2 MB of HTML and
  went over budget. The nightly CI run reseeds, so it isn't affected. Paging My Tasks like
  large projects (D51) is a follow-up for phase 9's polish.
- Scheduled emailed reports are Release 2 in the spec; they are built now because they reuse
  the export path, and email waits for the provider.

### Still open

- From Release 1: production deploy (hosting choice and GitHub repository), email provider
  and VAPID keys, a manual screen-reader pass.

## Release 1 checks (four of five done; production deploy waiting on hosting)

Full write-up: `docs/release-1.md`. Decisions D51–D57.

### Done

- **Security review (OWASP Top 10)**. Fixed: no Content-Security-Policy (now a per-request
  nonce policy), no HSTS, no rate limits on exports, search and push changes (now per person
  in Redis), push endpoints accepted any HTTPS URL (an SSRF path through the worker; now only
  the browser vendors' push services), and deployed services would start with placeholder
  secrets (now they refuse). Added Dependabot. Everything else checked out: access control,
  injection, sanitising, CSV formulas, CSRF, open redirects, sessions.
- **Accessibility check**. axe already passed everywhere; a keyboard walk-through found and
  fixed four Level A issues: no skip link, focus left behind when a task opens (now moves into
  the panel; Escape closes it and returns to the row), a "C" shortcut that was advertised but
  did nothing, and single-key shortcuts that couldn't be turned off. The "?" shortcut list the
  spec asks for now exists. Covered by `tests/e2e/keyboard.spec.ts`.
- **Load test at seed scale** (500 people, 100,000 tasks). The first run found the project
  page at 3.2 s, its board at 2.8 s and Needs attention at 8.7 s. After paging large projects,
  per-column board limits, indexed Needs attention and faster staleness counting, every target
  meets its budget at the modelled peak on the final build: worst read p95 255 ms (budget 300,
  the 2,000-task project table), worst write p95 76 ms (budget 500). It runs nightly in CI. At twice the peak one web process is at the edge,
  so production runs two or more.
- **Backup and restore**. Backup and restore-test scripts are implemented and rehearsed on the
  seed-scale data: restored, migrated, row counts matched, audit log still append-only,
  signed-in smoke tests passed on the copy, copy dropped; 7 seconds. The weekly CI job runs the
  same rehearsal until a host exists.

### Checks

Unit 182, integration 194 (+5 todo; new `security.test.ts`, 6 tests), end-to-end 63 (desktop + phone,
new `keyboard.spec.ts`, axe light and dark). Lint, format and typecheck clean. Migrations: no
drift; the one new migration adds two indexes. `pnpm audit --prod --audit-level high`: no known
vulnerabilities. JS budget: heaviest route 192.1 KB gzip of 200 KB (a project with a task
open). It measured 200.9 KB before toasts moved to first use (D57). Lighthouse passes signed in
(12 pages, 5 runs each) and signed out. Total-blocking-time warnings only (225 ms and 249 ms
against the 200 ms warning line; the error line is 400 ms). The first signed-in run crashed
inside Lighthouse (`NO_NAVSTART` trace error on the task page); the re-run passed every page.
Load test at seed scale: all 15 targets within budget. One integration run had a single
failure whose details weren't captured; the next two full runs passed, so it is recorded here
as an unexplained flake to watch in CI.

### Still open

- **Production deploy of v1.0.0 through the pipeline**: needs the hosting choice and the
  GitHub repository. Then: the host adapter (`scripts/deploy/targets/<host>.sh`), environment
  secrets, `DEPLOY_TARGET`, push, tag `v1.0.0`.
- Email provider and VAPID keys.
- A manual screen-reader pass (VoiceOver, NVDA) before the first production release.

## Phase 6: activity and audit (complete; Release 1 checks pending)

### Built

- **Activity signals (§6.1)**: when each person last opened a task (at most one view per 5
  minutes), last sign-in and last active, last update on each task (who, what, when), last
  time logged, and "seen by" on tasks and their latest comment. Each category has its own
  switch in Admin → Activity and privacy. Signals appear in a task's History panel for Admins,
  the workspace's managers and reporting managers, and as "Last active" in Admin → Users.
- **Staleness (§6.1)**: not opened, no update and no time logged, each with a threshold in
  working days. Weekends, holidays and approved leave don't count. Stale tasks appear in Needs
  attention with the reasons. Admins record approved leave.
- **Task History (§6.3)**: a timeline of every audited change, comment, timer, time entry,
  approval and follow-up, filtered by type, with private notes kept private and IP and device
  for Admins only. Description version history with view and restore.
- **Org audit log (§6.3)**: Admin → Audit log with search, filters in the URL, paging and CSV
  export, subject to restricted-workspace rules.
- **Retention (§6.3)**: retention periods set in Admin; the nightly job is the only path that
  deletes audit entries and logs each purge.
- **Transparency (§6.2)**: a public privacy page that matches the live switches, an onboarding
  notice shown until acknowledged, and a My data page with a full JSON download.
- **Erasure (§6.3)**: the Super Admin can replace a deactivated person's identity with a
  pseudonym; their records stay.
- The seed adds sign-in activity, task views, last updates, one stale task (MOB-22) and a week
  of approved leave.

### Exit criteria status

| Criterion                                                                  | Status                                                                                                                                                                                 |
| -------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Signals, staleness, History tab, audit log, retention, My data and privacy | Built and tested: integration `tests/integration/activity.test.ts` (13), unit `tests/unit/activity.test.ts` (11), end to end `tests/e2e/activity.spec.ts` (7) and axe on the new pages |
| Every time calculation and permission rule has a test                      | Working-day staleness (time zones, weekends, holidays, leave), view throttling, who sees signals, restricted History and audit scope, append-only and purge, erasure                   |

### Checks

Unit 181, integration 188 (+5 todo), end-to-end 59 (desktop + phone, axe light/dark on the
new pages including the signed-out privacy page). JS budget: highest route 199.6 KB gzip of
200 KB (a project with a task open). The first build measured 200.1 KB because the privacy
notice was a client component in the app shell; it is now a server component with a form and
costs nothing (D49). History, activity and description versions load only when opened.
Lighthouse passes signed in (12 pages, 5 runs each) and signed out; two runs gave
total-blocking-time warnings (201.5 ms and 216 ms against a 200 ms warning line), as in
phase 5. `pnpm audit --prod --audit-level high`: no known vulnerabilities. Migrations: no
drift; the new migration only adds columns and tables.

### Release 1 (after phase 6) still to do

The spec closes Release 1 with a security review, an accessibility check, a load test at seed
scale, a backup restore and a production deploy of tag v1.0.0 through the pipeline. The
reviews can be done here; the restore and the deploy need the hosting choice and the GitHub
repository.

## Phase 5: time tracking (complete)

### Built

- **Who is tracked (§5.1)**: organization default, then workspace, then person, then task;
  each level can override the one above. Admin → Time tracking shows the defaults, each
  workspace and a "Who is tracked" list that says which level decided for each person. Managers
  can set a task to required or not required.
- **Timers (§5.3)** that live on the server: start, pause, resume, stop from the task or the top
  bar. Starting a second timer asks to switch; two tabs or devices racing end with one timer.
  Timers stop when a task is done, moved to Trash, or someone loses access or is deactivated.
- **Forgotten timers (§5.3)**: after the idle limit a "Still working?" popup that can only be
  answered; no answer pauses the timer at the last moment the person was seen. At the end of the
  working day the timer pauses and asks the person to keep or discard the time since they were
  last active. Limits are set in Admin.
- **Estimates and overrun (§5.4, §5.5)**: estimates required before tracked work starts; 80 %
  and 100 % alerts to the assignee and managers; overrun reason asked when stopping over the
  estimate; changes after time is logged go through approval; managers can lock an estimate;
  full estimate history; projected finish from the assignee's working hours.
- **Manual entries (§5.6)** by start/end or duration, with overlap checks, a lock after a set
  number of days, optional manager approval per entry, and corrections by managers with a
  required reason (audited).
- **Timesheets (§5.7)**: a week per person with tasks by day, scheduled hours and utilisation,
  "Restricted work" as hours only, submit for approval, approve or decline with a comment, and
  CSV or Excel export.
- The worker runs the forgotten-timer check every minute. The seed has an untracked workspace
  (Operations), people who opted out and in, a manual-entry lock on Website, holidays, and
  non-overlapping timer entries for the logged time on each task.

### Exit criteria status

| Criterion                                          | Status                                                                                                                                                                                                            |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Timer state machine, concurrency, time-maths tests | Passing: unit `tests/unit/timer.test.ts`, `time-tracking.test.ts`, `tracking.test.ts`; integration `tests/integration/time.test.ts` (19 tests, including two racing starts and a repeated start against Postgres) |

### Checks

Unit 162, integration 175 (+5 todo), end-to-end 52 (desktop + phone, axe light/dark). JS
budget: highest route 199.5 KB gzip of 200 KB (a project with a task open). It first measured
203.7 KB; the fix was to send the task's time summary with the task and load the entries panel
on request (D41). Lighthouse passes signed in (12 pages, 5 runs each) and signed out. One run
reported a total-blocking-time warning (median 203.5 ms against a 200 ms warning line, other
runs 68–321 ms); it is a warning, not a failure, and is worth watching in phase 9. `pnpm audit
--prod --audit-level high`: no known vulnerabilities.

### Not done in phase 5 (and where it goes)

- Device push for timer alerts needs the VAPID keys (D33); in-app and email work now.
- Rounding and overtime rules are not in the spec (D42).

## Phase 4: collaboration (complete)

### Built

- **Comments (§7.1)** on every task: threads with replies, rich text with @mentions (only
  workspace members who can see the comment can be mentioned), edit with an "edited" marker and
  full history, delete, reactions, resolve and reopen threads. Comments are searchable through
  the same permission filter as everything else.
- **Manager notes (§7.2)**: managers and the assignees' reporting managers can post a note that
  is either "Private" (never shown to assignees, on any surface) or "Visible to assignee".
- **Follow-ups (§7.3)**: "Ask for an update" now, once later, or on a weekly schedule. Asks wait
  for the person's working hours, leave and quiet hours; the reply window counts working time.
  The ask is a popup that can only be answered (progress, notes, blockers); the answer is posted
  on the task. Missed asks show in Needs attention; two misses in a row escalate to the
  requester's manager. Follow-ups stop when the task closes and move with reassignment.
- **Approvals (§7.4)**: completing a task without the right to, and changing an estimate after
  time is logged, become approval requests routed to the right people, with reminders and
  escalation one level up the reporting line, then to Admins. Approve or request changes from
  the task banner or from Needs attention.
- **Notifications (§8)**: Inbox with unread, snoozed and all; mark read/unread, mark all read
  (with undo), snooze; badge in the sidebar that updates live and stays in sync across devices.
  Toasts bottom-right (6 s, pause on hover, at most 3 with "+N more"). Device notifications
  through Web Push with a service worker, asked for in context, with a clear message when the
  browser has blocked them and an explanation for iPhone and iPad. Email per preference, urgent
  items emailed if unread after 15 minutes, daily or weekly digests at the start of the
  working day. Notification settings per person (channels per trigger, working hours, quiet
  hours, away until, digest, sound) and organization defaults with mandatory triggers for Admins.
- **Needs attention (§7.5)** for managers: approvals, overdue, blocked, missed follow-ups, over
  estimate, stale and needs-reassignment, across the workspaces they manage and the people who
  report to them.
- The phase-0 sample Inbox and Needs attention screens are replaced with real data. The seed
  has a comment thread with a mention, a private and a visible manager note, Inbox items, a
  scheduled follow-up and a pending approval.

### Exit criteria status

| Criterion                                                | Status                                                                                                                                                                                                         |
| -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Popup rules tested across two tabs and a closed app      | Passing: `tests/e2e/notifications.spec.ts` (two tabs of one person: toast and mandatory popup only in the last-focused tab, badge in both; app closed: Inbox and the unanswered popup wait for the next open)  |
| Private comments invisible to assignees on every surface | Passing: integration `tests/integration/private-comments.test.ts` (comment list, counts, search, mentions, notifications, Inbox, realtime, device and email content) and e2e `tests/e2e/collaboration.spec.ts` |

### Checks

Unit 138, integration 156 (+5 todo), end-to-end 51 (desktop + phone, axe light/dark, now
including the new pages). JS budget: highest route 198.0 KB gzip of 200 KB (a project with a
task open); comments and follow-ups load when scrolled into view to stay under it. Lighthouse
(signed-in, 5 runs per page): LCP medians 0.61–0.64 s, TBT medians 76–125 ms, CLS ≤ 0.016;
signed-out pages pass. The Inbox first failed LCP (3.4 s) because the device-notification
prompt painted late as the largest text; it is now a one-line strip.

### Not done in phase 4 (and where it goes)

- Attachments need storage tied to the hosting choice (D30).
- Presence on a task (phase 9 polish).
- "Estimate threshold" and "timer auto-paused" notifications fire once time tracking lands
  (phase 5).

## Phase 3: restricted workspaces end to end (complete)

### Built

- **Every §2.2 surface filtered on the server** by the one policy module (`src/server/access.ts`).
  Restricted items are invisible to non-members, Admins and Super Admins who are not members
  included: direct URLs and ids give the same 404 as a missing page, and writes refuse with the
  same answer as for a missing id.
- **Notifications and realtime**: the outbox relay re-checks every recipient at send time and
  drops anyone who can no longer see the task or workspace. Realtime subscriptions to a
  workspace or task are checked against the database and refused exactly like missing ones.
  Events carry ids only, never titles or text.
- **Membership changes (§2.4)**: removing someone from a restricted workspace, demoting them to
  Guest or deactivating them cleans up at once: assignments (with "needs reassignment" when
  they were accountable), favourites, recents and running timers. Their open sessions get an
  "Your access changed" popup, leave the realtime rooms, and land on My Tasks. Sign out
  everywhere and deactivation disconnect every open tab.
- **Moves between workspaces (§3.5)**: "Move to another project…" in the task menu shows a
  preview first (new key, status mapping, custom fields that will be dropped, assignees who
  will be removed, links that will break), then moves the task with its subtasks. Only a
  Super Admin can move work out of a restricted workspace. The audit trail records the move
  in both workspaces.
- **Org audit log** scoped by role: Admins don't see entries from restricted workspaces they
  are not in.

### Exit criteria status

| Criterion                                                          | Status                                                                                                                      |
| ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------- |
| One test per §2.2 surface, run as a non-member, all return nothing | Passing: `tests/integration/restricted-surfaces.test.ts`, run as an Admin, a non-member Super Admin and a Member (37 tests) |
| Membership changes take effect at once (§2.4)                      | Passing (integration + e2e: removed user sees the popup and loses the workspace)                                            |
| Moves follow §3.5                                                  | Passing (5 integration tests + e2e)                                                                                         |

Surfaces that arrive in later phases (attachments, emails/push/digests, presence, reports and
dashboards, exports, webhooks, API tokens, calendar sync, chat, automations, AI) are listed in
the same file as `todo` with their phase, so they can't be forgotten.

### Checks

Unit 119, integration 93 (+5 todo), end-to-end 47 (desktop + phone, axe light/dark), JS budget
167.9 KB gzip of 200 KB. Lighthouse (60 runs, 12 signed-in pages): LCP median 0.62 s, CLS 0,
TBT median 132 ms; signed-out pages pass. The dashboard was rendered on the server to bring its
blocking time back under budget (D28). The end-to-end run now starts the web app, realtime gateway and worker
together.

## Phase 2: tasks (complete)

### Built

- **Task fields (§3.1)**: editable title, rich-text description (Tiptap, sanitised on the
  server, rendered without raw HTML), priority, several assignees with one accountable,
  due date with optional time, start date, estimate (baseline kept), labels, custom fields
  (8 types), checklist, progress, recurrence, archive.
- **Workflow (§4)** on the server: only allowed moves; reasons for Blocked, reopen and
  restore; paused tasks return to where they came from; open blockers and required subtasks
  stop Done (managers can override with a reason); overrun reason before review or done;
  approval when review is required, never by the person who did the work; running timers
  stop on pause, done and cancel. Per-workspace settings: rename and add statuses within
  categories, remove or allow moves, review and approver, subtask depth.
- **Subtasks and links (§3.2)**: nesting limit per workspace; blocked by / blocking with cycle
  detection; related tasks; links never cross into or out of a restricted workspace.
- **Views (§3.3)**: table (bulk edit), board (drag and drop), list, calendar, timeline; My
  Tasks, Assigned by me, Overdue, Waiting on others; filters in the URL; saved and shared
  views; favourites and recents (access-filtered); full-text search in the palette.
- **Trash**: a parent and its subtree go and return together; a lone subtask restores to the
  project root; content erased after 30 days, logged time kept.
- **Templates (§2.5)**: save a task or project as a template; create from one. Structure only.
- **Recurrence (§3.4)**: on schedule (worker job, idempotent) or on completion; fresh copies;
  "previous occurrence still open" flag.
- **Optimistic UI and conflicts**: edits show at once and roll back with the server's reason;
  a stale write shows what changed with "Keep theirs" / "Apply mine"; lost connections retry
  for 60 seconds.

### Exit criteria

| Criterion                         | Status                                                                                                                                                        |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Workflow tests pass               | Passing: 104 unit (domain) and 51 integration tests covering every §4 rule against the database                                                               |
| Search and views obey permissions | Passing: permission matrix includes search; palette never returns restricted tasks to non-members (e2e); favourites, recents and Trash are filtered by access |

### Bugs found and fixed during the phase

- A person's own quick edits conflicted with each other (second edit carried an old version).
- `duplicateTask` would have copied an arbitrary visible task when given a malformed id.
- Board drops were lost when dragged faster than React re-rendered.
- Several accessible-name mismatches (assignee button, inline edits, calendar cells).
- The calendar view painted its content late (LCP ≈ 3.6 s) because it rendered only in the
  browser; it now renders on the server (0.62–0.83 s).
- Leaving or reloading the page while a save was still in flight dropped the save; the
  browser now asks first while any save is pending.

## Phase 1: auth and access (complete)

### Built

- **Accounts (§1.4)**: invite-only (public sign-up disabled), invitation links that work once
  for 7 days (only a hash is stored), email/password with Argon2id, account lockout after 5
  failures in 15 minutes, password reset that signs you out everywhere, Google and Microsoft
  SSO when configured (an SSO login links to an existing account only on a provider-verified
  email, and creates an account only from a pending invitation), TOTP two-factor with recovery
  codes, required 2FA per role or for restricted-workspace members, email-domain allow-list,
  session list with per-device and "everywhere" sign-out. Logins, logouts and security
  changes are audited.
- **Access model (§1.1–1.3, §2.1)**: org roles, workspace roles and the reporting line are
  separate. One policy module (`can()`) plus database filters applied inside every query.
  Restricted workspaces are invisible to non-members, Admins included; missing, malformed
  and inaccessible ids all give the same 404 page and status.
- **Real data**: sidebar workspaces and projects, project table and board, task pages, My
  Tasks and command-palette search all read from the database, filtered by access.
- **Admin settings**: users (invite, role, reporting manager with loop prevention,
  deactivate/reactivate per §1.5, last Super Admin protected), workspaces (create, members,
  roles; restricted membership Super Admin only; removal clean-up per §2.4 so far), security
  settings (Super Admin).
- **Seed**: same people, projects and tasks as the approved designs, one demo user per role,
  `--reset` for repeatable test runs.

### Exit criteria

| Criterion                                                  | Status                                                                                                                                                                                                                                                     |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Permission matrix tests pass for every role and visibility | Passing: 3 org roles × 4 workspace roles (incl. non-member) × 3 visibilities, plus guests, deactivated and another org; each case checked against the spec table, `can()`, the DB filters and the page queries. A deliberately broken filter made it fail. |
| All CI checks green locally                                | Passing (see counts below)                                                                                                                                                                                                                                 |

### Tests

- Unit 81, integration 30 (auth 12, admin 9, permission matrix 5 groups, event flow 4),
  end-to-end 35 (including invite → accept → 2FA → sign in with a code → deactivation ends
  the session).
- Speed (signed in, 5 runs per page): LCP 0.61–0.81 s, CLS 0, accessibility 100 on all 10
  pages; first-screen JS 168–174 KB.

### Not done in phase 1 (and where it goes)

- Email delivery provider (console transport for now, D13). Needed before go-live.
- §2.4 removal: closing live realtime subscriptions and cleaning notifications, favourites
  and recents arrive with phases 3–4, where those features exist.
- Status changes and timers persist from phases 2 and 5 (D17).
- Screens still on sample data, clearly labelled: inbox, needs attention, timesheet,
  dashboard, time-tracking settings.

## Phase 0: design and foundations (in progress)

### Built

- **Design system**: colour, type, spacing, radius, shadow and motion tokens for light and
  dark (`src/app/globals.css`); components in `src/components/ui`; a component gallery at
  `/gallery` showing every component and the five required screen states.
- **Screens on sample data**: app shell (sidebar, top bar, mini-timer, theme switch, mobile
  drawer), My Tasks, project table, board, task detail as side panel and full page, inbox,
  sign-in, 404. Working interactions: allowed-only status moves with Undo toast, timer
  start/stop with the switch-timer popup, mandatory follow-up popup.
- **Domain rules with tests**: workflow transitions (§4), timer state machine and time maths
  across midnight and daylight saving (§5.3), tracking precedence (§5.1), due dates (§3.1),
  the policy module for roles and workspace visibility (§1, §2).
- **Foundations**: Prisma schema and first migration, database guarantees (one running timer
  per user, append-only audit log), audit + outbox in one transaction, outbox relay worker,
  token-authenticated realtime gateway, health checks for all three processes, seed data.
- **CI/CD**: see README "CI/CD".

### Exit criteria status

| Criterion                                                                  | Status                                              |
| -------------------------------------------------------------------------- | --------------------------------------------------- |
| Phase-0 screens approved by [COMPANY]                                      | Approved (2 Dec 2026)                               |
| Accessibility passes on all screens (axe, light + dark, desktop + phone)   | Passing                                             |
| Speed budgets pass (LCP < 2 s, CLS < 0.1, JS ≤ 200 KB)                     | Passing: LCP ≈ 0.77 s, CLS 0, JS 166–175 KB         |
| Health checks pass                                                         | Passing (web, realtime, worker; also in containers) |
| An audited event travels to a subscribed client                            | Passing (integration test)                          |
| A merged change reaches staging automatically; production via approved tag | Pipeline written; **needs GitHub repo + host**      |
| Rollback rehearsed on staging                                              | **Needs host**                                      |

### Not yet built in phase 0

- Screens still to design: timesheet, manager needs-attention inbox, a dashboard, admin settings.
- Command palette (Cmd/Ctrl+K) behaviour, virtualised lists, TanStack Query cache wiring.
- Host adapters in `scripts/deploy/` (D9), preview deployments per pull request.

### Follow-ups recorded

- realtime/worker images are ~1.5 GB because they carry full production `node_modules`
  (Next.js included). Bundle both services with esbuild so their images hold only their own
  code and the Prisma client.
- Web image exits with 143 on SIGTERM (Next.js default); add a graceful-shutdown wrapper.
- Correction: the first commit's JS was later measured at 213.6 KB, over budget; the earlier
  175 KB figure was taken before the last changes in that commit. Fixed by D12.
- Measure real interaction latency (INP proxy) in the end-to-end suite (D11).

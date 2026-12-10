# Decisions

Choices the spec left open, or deviations from it. Format: decision, alternatives, reason.

## D1. Next.js 16 and React 19.3

- Alternatives: Next.js 15.
- Reason: current stable at project start; long support window. `next lint` is gone in 16, so
  ESLint runs directly with `eslint-config-next`.

## D2. Prisma 6.19 (not 7 or 8)

- Alternatives: Prisma 7 (driver adapters, new config file); 8 is a release candidate.
- Reason: 6.19 is mature and stable. Upgrade to 7 once phase 1 is in, as its own change.

## D3. TypeScript 5.9 (not 7)

- Alternatives: TypeScript 7 (native compiler).
- Reason: Next.js and typescript-eslint tooling depend on the JavaScript compiler API.

## D4. Single package, not a monorepo

- Alternatives: pnpm workspace with apps/web, apps/realtime, apps/worker.
- Reason: the three processes share domain code and the Prisma client; one package keeps
  imports simple. Each process still ships as its own image (Dockerfile targets).

## D5. Database-level guarantees

- One running timer per user: partial unique index `time_entries_one_running_per_user`.
- Audit log append-only: trigger refuses UPDATE and DELETE; only the retention job may delete,
  inside a transaction that sets `app.audit_purge`.
- Follow-up (before release 1): run the app with a database role that has no UPDATE/DELETE
  grant on `audit_log`, so the setting cannot be used by app code at all (SPEC.md §6.3).

## D6. Realtime authentication

- Short-lived HMAC token (`src/server/realtime-token.ts`) issued by web, verified on connect.
  Sockets join only their own user room. Workspace channels are refused until phase 1 wires
  the policy module to subscriptions (deny by default).

## D7. 404 checks sit in layouts, above loading boundaries

- A `loading.tsx` starts streaming with status 200. To keep a real 404 for missing and
  restricted resources (SPEC.md §2.2), access checks run in the route's `layout.tsx`.

## D8. Self-hosted Inter via @fontsource-variable

- Alternatives: `next/font/google` (downloads at build time).
- Reason: builds work without access to Google Fonts; one self-hosted font as required.

## D9. Container host: to be chosen

- Images are built and pushed to GHCR. The deploy workflow calls host adapters in
  `scripts/deploy/` only when the `DEPLOY_TARGET` variable is set. Candidates: Fly.io,
  Render, Railway, AWS ECS, a VM with Docker Compose. Needs: three long-running processes,
  managed PostgreSQL 16 and Redis 7, rolling deploys, secrets store.

## D10. Accessible colour tokens

- Separate `--accent-text` (links) and `--danger-solid` (filled buttons) tokens, because the
  colour that reads well as text on a dark background is too light behind white text.

## D11. Total blocking time: fail at 400 ms, warn at 200 ms

- Alternatives: fail at 200 ms (first setting).
- Reason: TBT is a lab stand-in for the spec's INP < 200 ms. Across five identical runs in the
  build sandbox one page ranged 84–255 ms, and the near-empty sign-in page had a 235 ms
  median, so a 200 ms gate fails at random, which §13.2 forbids for required checks. 400 ms
  still catches real regressions. Follow-up: measure real interaction latency (click → next
  paint) in the end-to-end suite and gate that at 200 ms.

## D12. Interactive libraries load on first use

- Dialogs (`Modal`), the mobile drawer, the command palette and the status menu load their
  Radix code the first time they open. The tooltip library was removed (unused).
- Reason: the first-screen JavaScript budget (§12). Before this change the app screens were
  211–225 KB against a 200 KB limit; after it, 185–191 KB.

## D13. Authentication: Better Auth 1.7 (not Auth.js)

- Alternatives: Auth.js v5.
- Reason: Auth.js’s email/password provider requires JWT sessions, which cannot be listed or
  revoked, so "sign out everywhere" and immediate deactivation (§1.4, §1.5) would not work.
  Better Auth keeps sessions in PostgreSQL, has TOTP 2FA with recovery codes, Google and
  Microsoft SSO, and a Prisma adapter. Passwords use Argon2id (`@node-rs/argon2`, OWASP
  parameters) instead of the library default.
- Email: console transport in development; a transactional provider is plugged into
  `src/server/mailer.ts` before go-live (needs a provider choice and an API key).
- Per-IP rate limiting uses the library’s in-memory store, which is per process. Move it to
  Redis when the web tier runs more than one instance. Account lockout (5 failures in
  15 minutes, stored in PostgreSQL) works across instances already.

## D14. No route-level loading skeleton where data is fast

- The project page’s `loading.tsx` streamed a skeleton first and the content second, which
  put LCP at ~3 s in 2 of 5 Lighthouse runs (all other pages ~0.6 s). Without it, 14 of 14
  runs were 0.61–0.81 s. Server-rendered pages whose data is fast render directly; skeletons
  remain for anything that loads after first paint (SPEC.md UI/UX still holds there).
- The font moved to `next/font/local` (preloaded, metric-matched fallback) for the same reason.

## D15. Who sees restricted workspaces in admin settings

- The Super Admin sees every restricted workspace’s name and member list in Admin settings,
  because only they can change its membership (§2.1). They still cannot open its content
  unless they add themselves, which is audited. Admins do not see restricted workspaces they
  are not members of anywhere, including admin settings.

## D16. Organisation security settings are Super Admin only

- §1.4 says "Admin can require 2FA per role"; §1.2 reserves org settings for the Super Admin.
  2FA requirements and the email-domain allow-list are treated as org settings: Super Admin
  only. Admins see the result (who has 2FA) in the Users list.

## D17. Status changes and timers stay in the browser until phases 2 and 5

- The approved designs let you change status and run timers. In phase 1 these remain local
  to the browser session (with Undo), clearly not persisted; phase 2 saves workflow moves on
  the server with the §4 rules, and phase 5 moves timer state to the server (§5.3).

## D18. Task keys

- Each project has a short key (e.g. WEB) and tasks are numbered per project (WEB-101). The
  migration that introduced them backfills existing rows before making the columns required.

## D19. Optimistic updates without TanStack Query (for now)

- The spec names TanStack Query for the client cache, updated by realtime patches. Pages are
  server components; edits go through server actions with an optimistic overlay
  (`src/components/app/store.tsx`), then a server refresh. Per-task queues and the newest
  known version prevent a person's own quick edits from conflicting with each other.
- TanStack Query arrives with realtime task updates (phase 4), when there is something to
  patch the cache with. Until then it would add weight without benefit.

## D20. Recurrence timing

- Occurrence dates are due dates. "On schedule" creates the next occurrence at 00:00 of its
  due day in the workspace timezone; "on completion" creates it when the current one is done.
  The job is idempotent: the series moves to the new task in the same transaction.

## D21. Search

- PostgreSQL full-text search with the language-neutral `simple` dictionary (English stemming
  would mangle Amharic and other languages), prefix matching, title weighted above
  description. Ranked ids (top 200) come from the index; the permission filter is applied in
  the query that loads them. `KEY-123` looks a task up directly.

## D22. Trash purge keeps a scrubbed row

- After 30 days a trashed task's content (title, description, checklist, labels, links,
  field values, assignees) is erased and the row is marked purged, so time logged on it still
  points somewhere and reads "Deleted task" (§3.3).

## D23. Board drag and drop uses the browser’s native API

- No drag-and-drop library (keeps the first-screen budget). Drops are accepted on any column
  and checked against the workflow on drop; the status menu offers the same moves by keyboard.

## D24. Deferred from phase 2

- Images and embeds in descriptions need file uploads (attachments arrive in phase 4).
- Workspace templates (§2.5): task and project templates are built; whole-workspace
  templates are left for phase 9 polish.
- Moving tasks between workspaces (§3.5) is in phase 3 by the build order.
- Estimate changes by assignees after time is logged need approval (§5.2); until approvals
  exist (phase 4) only a workspace manager can make that change.

## D25. Realtime events carry ids, and recipients are re-checked at send time

- An outbox row names who should hear about a change; the relay asks the policy module again
  just before publishing, so someone removed in the meantime gets nothing. Payloads hold ids
  only; the screen fetches what it shows through the normal access-filtered queries.

## D26. Losing access ends the session’s view of it, not the session

- Removal from a workspace sends an "access revoked" notice: open tabs leave that workspace’s
  realtime rooms and show a popup that can’t be dismissed except with OK, which takes them to
  My Tasks. Deactivation and "sign out everywhere" disconnect every socket.

## D27. Moves between workspaces always preview first

- The same server function produces the preview and does the move, so what the preview says is
  what happens. Subtasks move with their parent and can’t be moved alone. Custom fields map by
  name and type; statuses by name, then by category. Only a Super Admin can move work out of a
  restricted workspace.

## D28. Speed budgets use the median of each metric

- Lighthouse runs every page five times. The budgets now check the median of each metric
  rather than one "median run" chosen by other metrics: a single run with a late script could
  be chosen and fail the build although the page met its budget in the other four. The limits
  themselves (LCP < 2 s, CLS < 0.1, TBT < 400 ms) are unchanged.
- The dashboard is now rendered on the server, with only its Chart/Table switch in the
  browser; its blocking time fell from about 420 ms to 70–220 ms.

## D29. One delivery path for every notification

- A change writes a "notify" outbox row in its own transaction. The worker then, per
  recipient: checks again that they can see the task, workspace and (private) comment; merges
  it into an unread row about the same task from the last 2 minutes ("3 updates on WEB-101"),
  except urgent items and private-comment items, which never merge; writes the Inbox row;
  sends it live to the person's open tabs; pushes to devices only when no tab is focused,
  outside quiet hours, and never for Low priority; emails per the person's settings. Every
  attempt is logged. Unread urgent items are emailed after 15 minutes.
- Devices get only "You have an update" for restricted workspaces: lock screens are not
  private.
- Read state lives on the server, so it syncs across devices; each change tells open tabs.

## D30. Attachments are deferred until hosting is chosen

- Attachments (§7.1) need object storage, virus scanning and signed URLs, which depend on the
  hosting choice still open. Comments, mentions and everything else in phase 4 are built; the
  attachment surface is listed as a `todo` in the restricted-surfaces test so it gets the same
  checks when it lands.

## D31. Popups and toasts follow the most recently focused tab

- All open tabs receive each live notification and update their badges. Only the tab focused
  most recently shows the toast or the follow-up popup; tabs agree on that over a
  BroadcastChannel. Tabs tell the server when they are focused (with a 30 s heartbeat, 45 s
  expiry), and that is what decides whether to push to devices.
- A follow-up ask is a popup that can't be dismissed, only answered. It reappears on the next
  open if the app was closed when it was sent. The answer is posted on the task as a comment.

## D32. Private manager notes are filtered in one place

- `commentWhere()` decides which comments someone can see, and every read uses it: the task's
  comment list, counts, search, notifications and the Inbox. Assignees never see a private
  note, whatever role they also hold. Mentions in a private note reach only people who can see
  it.

## D33. Device notifications are asked for in context

- The browser's permission prompt appears only when someone presses "Turn on" (Inbox banner
  or Notification settings), never on page load. When the browser has blocked notifications we
  explain how to allow them; on iPhone and iPad we explain that the app has to be added to the
  home screen first. Without VAPID keys configured the server sends no pushes and says so.

## D34. Deferred from phase 4

- Presence ("who else is viewing this task") is not built yet; it rides on the same realtime
  rooms and is left for phase 9 polish.
- "Estimate threshold" and "timer auto-paused" notifications exist as triggers and settings,
  and start firing when time tracking lands in phase 5.
- Whether Super Admins can read audit entries for restricted workspaces they are not in is
  still an open question from phase 3.

## D35. Timers live on the server

- A running or paused timer is a row in `timers`; the open time entry is the source of truth
  for elapsed time. The top bar, the task and every other tab or device read the same row, so
  closing the browser does not lose or double-count time. The database allows one running
  timer per person (partial unique index); two tabs starting different timers at once end with
  exactly one running and the other told "Another timer started at the same moment."
- The browser checks in every 30 s (and on focus, coming back online, and timer events) with a
  plain GET to `/api/timers`, not a server action. Next.js runs a page's server actions one at
  a time, so a background read as an action held up the user's own edits. The task's time
  details use a GET route for the same reason.
- Each check-in records `last_seen_at`. The forgotten-timer check runs before that is updated,
  so a laptop that slept for three hours still counts as three idle hours when it wakes.

## D36. Overlapping time is refused by the database

- An exclusion constraint (`time_entries_no_overlap`, btree_gist) stops two live entries of
  one person overlapping; removed and declined entries don't count. The app checks first to
  give a readable message ("This overlaps time you already logged (09:00–10:30)."), and the
  constraint catches the races.

## D37. Starting a timer needs an estimate where tracking is on

- §5.4 requires an estimate before work starts on tracked tasks, so the same rule applies to
  moving such a task into an active status and to starting its timer. Done and cancelled
  tasks can't be timed ("Reopen the task…"). Marking a task done, moving it to Trash, losing
  access or being deactivated stops its timers first (`stopTimersOnTasks`).

## D38. Estimate alerts fire once per estimate

- The 80 % and 100 % alerts are recorded per estimate version, so each fires once; raising
  the estimate starts a new version and the alerts can fire again. If one entry jumps straight
  past 100 %, only the 100 % alert is sent. Managers can lock an estimate; only they can then
  change it.

## D39. Each hand-logged entry is approved on its own

- Where a workspace requires approval for manual time, every entry is its own approval request
  (other approval types keep one pending request per task). The entry counts only once
  approved; a declined entry stays visible, struck through, and no longer blocks that time.
  Managers' own entries need no approval.

## D40. Timesheets

- A week is submitted to the person's reporting manager, or to Admins when they have none. A
  decline needs a comment. Once submitted, the week's entries are locked until it is declined.
  Time on tasks in workspaces the viewer can't see shows as one "Restricted work" row with
  hours only.
- Excel export is written by a ~100-line XLSX writer (`src/lib/xlsx.ts`, a stored zip of
  five XML parts) instead of a spreadsheet library, which would add a large dependency for one
  sheet of plain cells. CSV cells starting with `= + - @` are quoted as text to block formula
  injection.

## D41. The task's time details load on request

- To keep a project page with a task open under the 200 KB budget, the projected finish and
  whether tracking is on arrive with the task from the server; "Log time" is in the Time
  header; the entries, corrections, estimate history, lock and tracking override load when
  someone presses "Show entries and history". The forgotten-timer and review popups load only
  when one is due.

## D42. Deferred from phase 5

- Payroll-style rounding and overtime rules are not in the spec and are not built.
- Timer notifications by device push need the VAPID keys (still open, D33).

## D43. Activity signals are telemetry, kept apart from the audit log

- §6.1 signals live in their own tables: `task_views` (last opened, one view per person and task
  per 5 minutes, enforced in a single SQL statement), `user_activity` (last sign-in, written
  with the login audit entry; last active, a Redis heartbeat from focused tabs that the worker
  flushes every minute) and `task_activity` (last update: who, what, when, written by the audit
  writer in the same transaction, so it can't disagree with the log). Timer events don't count
  as an update; comments do.
- Each category has its own switch (view tracking, read receipts, login activity). Off means
  nothing new is recorded and the category is hidden everywhere; older rows age out through
  retention rather than being deleted at once, so switching off and on again by mistake loses
  nothing. Alternatives: delete on switch-off (irreversible for a misclick).
- Who sees signals is a policy action, `task.viewActivity`: Admins, the workspace's managers
  and the assignees' reporting managers, always within what they can see. Person-level signals
  (last sign-in, last active) follow the same idea: Admins, managers of a workspace the person
  belongs to, and anyone above them in the reporting line.
- "Seen by" for comments is derived from task views (a view after the comment counts), not
  stored per comment.

## D44. Staleness counts working days by the assignee's calendar

- Not opened, no update and no time logged each have a threshold in working days (default 5,
  7 and 5; empty switches a flag off). Days are counted in the accountable assignee's time zone
  and working days, skipping organisation holidays and approved leave. A signal that never
  happened counts from the task's creation. Paused work isn't flagged; "no time logged" applies
  only where tracking is on. Flags replace the old fixed 7-day rule in Needs attention.
- Approved leave is a new `leave` table that Admins manage (Admin → Activity and privacy).
  The older "away until" date in notification settings stays as a personal do-not-disturb.

## D45. History is read from the audit log

- The task History tab is a view over audit entries for the task and its comments, time
  entries, approvals and follow-ups, filtered by type (changes, status, comments, time,
  approvals). Comment entries follow the comment's visibility, so a private manager note's
  history is as invisible as the note. IP address and device are shown to Admins only.
- It opens on request ("Show history") inside the task, rather than as a separate tab bar, to
  keep the task panel under its JS budget; the filter chips inside it act as the tabs.

## D46. Description versions

- Every saved description is a version (`description_revisions`). Saves by the same person
  within 10 minutes update one version, so autosave while typing doesn't create dozens. The
  version a task was created with is kept as is. Restoring writes the old text as a new
  version; nothing is lost. The first edit of a description written before history existed
  stores the replaced text first.

## D47. Org audit log, retention and the purge

- Admin → Audit log: search (person, task key, action), filters (person, action group,
  source, date range) in the URL, keyset paging, and CSV export of the same filtered view
  (audited as `audit.export`). Scope as before: Admins see everything except restricted
  workspaces they aren't members of; the Super Admin sees all.
- Retention is an organisation setting (audit log 365–3,650 days, default 3,650; activity
  signals 30–1,825 days, default 365) instead of the `AUDIT_RETENTION_DAYS` environment
  variable, which is retired. The nightly job deletes in batches of 5,000 inside transactions
  that switch on `app.audit_purge`, the only way past the append-only trigger, and writes one
  `audit.purge` entry per organisation with the count and cutoff.

## D48. Erasure replaces identity, keeps the record

- The Super Admin can erase a deactivated person: name becomes "Former user XXXX", email an
  unusable placeholder, and their sign-in methods, sessions, devices, leave and activity
  signals are deleted. Tasks, comments, time and audit rows stay and now show the pseudonym.
  IP addresses already in audit rows stay with the rows (the log is append-only); they age out
  with retention.

## D49. Transparency

- One component describes exactly what is recorded, driven by the live switches, and is used
  by both the public `/privacy` page and each person's My data page (Settings → My data, also
  in the command palette). My data shows the person's profile, activity signals, counts, recent
  task views and audit entries, and "Download my data" exports everything as JSON (audited
  as `me.export`).
- The onboarding notice is a small, non-blocking panel at the bottom of every page until the
  person presses "Got it". It is a server component with a plain form, so it adds no
  JavaScript to any page.

## D50. Deferred from phase 6

- Release 1 tasks (security review, accessibility check, load test at seed scale, backup
  restore, v1.0.0 through the pipeline) need the hosting choice and the GitHub repository.
- The project page with a task open is at 199.6 KB of 200 KB; the next feature on that page
  must first make room (candidates: the description editor toolbar, the status menu).
  (Resolved in Release 1 by D57.)

## D51. Large projects load a page at a time

- Release 1's load test (500 people, 100,000 tasks) found a 2,000-task project took 3.2 s and
  its board 2.8 s: every row was rendered and sent. The table, list, timeline and calendar now
  show the first 200 top-level tasks with "Show more" (the limit is in the URL, so Back and
  shared links keep it), and the header says "200 of 1,823 tasks". The calendar's page is the
  earliest due first. The board shows the first 50 cards of each column, with the column's
  real count and "Show all N in the table", which opens the table filtered to that status.
- Totals come from one grouped count per page view, so the numbers stay exact when filters
  change.

## D52. Needs attention at scale

- The list used to read up to 1,000 arbitrary open tasks and check each; at scale that took
  1.3 s and missed most of what it should list. Each kind is now its own indexed query, most
  urgent first (most overdue, longest untouched), capped at 100 per kind with "Showing the 100
  that have waited longest". New indexes on `tasks(due_at)` and `tasks(updated_at)`.
- Working-day counting for staleness is now arithmetic (whole weeks at once, then holidays and
  leave taken off) instead of a day-by-day walk, and time-zone formatters are reused instead
  of built per call. A unit test checks it against the day-by-day count on 300 random cases.
  Needs attention went from 1,265 ms to 74 ms of server time at seed scale.

## D53. Load model and budgets

- `scripts/load-test.mjs` drives real pages, GET routes and server actions (called the way the
  browser calls them) with arrivals at a fixed rate, so slow answers don't slow the test down.
  The modelled peak is a fifth of 500 people active, one request each every ten seconds: 10
  requests a second, spread over 15 targets for 90 s. Budgets are §12's: p95 under 300 ms for
  reads, 500 ms for writes. It runs nightly in CI on a seed-scale database
  (`pnpm db:seed:scale`).
- At twice the modelled peak one web process is at the edge (two pages at 300–311 ms p95), so
  production runs at least two web instances behind the load balancer.

## D54. Security hardening from the Release 1 review

- **Content-Security-Policy** with a per-request nonce set in `src/proxy.ts`; scripts run only
  with the nonce ('strict-dynamic' for Next.js's own chunks). Styles allow inline attributes,
  which can't run code. Every page now renders per request (the root layout calls
  `connection()`), which is what a nonce needs; the three pages that were static are trivial.
- **HSTS** and Cross-Origin-Opener-Policy once served over HTTPS.
- **Rate limits per person** in Redis, shared by all web instances: exports 10 a minute, search
  120, push subscription changes 20. A Redis outage allows requests rather than locking people
  out. Sign-in, password reset and 2FA keep Better Auth's limits plus account lockout.
- **Deployed services refuse placeholder secrets**: when APP_URL is HTTPS, the web, realtime
  and worker processes stop at start-up if a secret is missing, short or a placeholder, or if
  the test-only `AUTH_RATE_LIMIT=off` is set.
- **Push endpoints** are limited to the browser vendors' push services (FCM, Mozilla, Windows,
  Apple), checked on save and again before sending; before, any HTTPS URL was accepted and
  the worker would POST to it (SSRF).
- The push subscription route also rejects cross-site Origins (the cookie is SameSite=Lax
  already). Dependabot now proposes weekly updates. Full findings: `docs/release-1.md`.

## D55. Keyboard use

- A "Skip to content" link is the first Tab stop on every signed-in page (WCAG 2.4.1).
- Opening a task from a row or card moves focus into its panel; Escape in the panel closes it
  and puts focus back on the row (WCAG 2.4.3). Escape in a field, editor, menu or dialog still
  belongs to that control.
- "C" now really opens New task in a project (the button already advertised it). "?" lists
  the shortcuts, also reachable from the command palette; single-key shortcuts can be turned
  off there per device, for speech-input users (WCAG 2.1.4).

## D56. Backups and the restore test

- `scripts/deploy/backup.sh`: a compressed `pg_dump` (custom format) plus a manifest with its
  checksum, migration level and row counts of the main tables. Storage is a host adapter
  (`scripts/deploy/targets/<target>.sh` with `upload_backup` and `fetch_latest_backup`), to be
  written with the hosting choice; without one the backup stays local and a deploy with a
  target set fails.
- `scripts/deploy/restore-test.sh` restores into a new throwaway database, applies
  migrations, compares row counts with the manifest, checks the audit log still refuses edits,
  optionally starts the app on the copy and runs the signed-in smoke tests, then drops the
  copy. Until a host exists, the weekly job rehearses the same scripts on a seed-scale
  database so they can't rot before the first production backup.

## D57. Toasts load on first use

- The toast library was in every page's first load (about 10 KB gzip) although a toast only
  ever follows something the person did or something arriving from the server.
  `src/lib/toast.tsx` keeps the same calls; the library and its container load on the first
  click or key press, or the first toast, and calls made before then are queued. Ids are
  chosen locally so "Connection lost" can be dismissed later. Every page is about 9 KB
  lighter; the heaviest (a project with a task open) went from 200.9 KB to 192.1 KB, which
  pays for this release's keyboard and paging work and leaves room for the next feature.

## D58. Status history is written by the database

- Cycle time, reopen rate and blocked time need every status change with its time. The audit
  log has moves, but it is retention-limited (D47) and tasks also change status through bulk
  edits, moves between workspaces and recurrence. A Postgres trigger on `tasks.status_id`
  writes `task_status_changes` (from/to status and category, who, when) on every change,
  whatever code path made it, so the history can't miss one.
- The table is append-only (a BEFORE UPDATE OR DELETE trigger raises), like the audit log,
  and is outside audit retention: KPIs for closed periods depend on it.
- The migration backfills existing tasks from the audit log's moves plus a creation row, a
  synthetic "first active" row where the task has `first_active_at` but no logged move, and a
  current-status row, so phase 1–6 data has usable cycle times.

## D59. Snapshots and corrections

- A worker job runs hourly at minute 7 and closes every day that has ended in each org's
  timezone (the first run backfills 730 days). Closing a day writes one fact per task
  completed that day (`kpi_task_facts`) and per person, project and day of logged time
  (`kpi_time_facts`).
- Each run also rechecks the last 30 closed days. If a fact changed (a reopen, a late time
  entry, a corrected estimate), it writes a new fact that supersedes the old one, with the
  reason "Changed after the day was closed", instead of rewriting it. Reports show a note
  when a period includes adjustments.
- Reports read facts for closed days and compute the open day (today) live, so numbers
  don't jump at midnight and today is never stale.

## D60. Who sees which report

- Scopes follow §9: Organisation for Admins (every workspace they can see; restricted
  workspaces they are not in are left out entirely, not shown as zero), Workspaces for
  Workspace Managers (the ones they manage), Team for reporting managers (direct reports) and
  Me for everyone. The page offers only the scopes the person has.
- Filters are checked against the scope on the server: a workspace, project or person
  outside it is dropped, so a hand-edited URL can't widen a report.
- Time in restricted workspaces still counts towards a person's utilisation in the Team and
  Me scopes (their hours are real, §2.3) but shows only as one "Restricted work" line.

## D61. Scorecard formula

- Five components, each 0–100: on-time rate; estimate accuracy (100 at a ratio of 1, falling
  linearly to 0 at 0 or 2); throughput against the median of people with work in the same
  workspaces, capped at 100; reopen (100 minus the reopen rate); responsiveness (share of
  follow-up requests answered). The score is the weighted mean of the components that have data.
- Weights are set by Admins (default all equal; all-zero is refused) along with the minimum
  sample (default 5 completed tasks); both changes are audited. Below the sample the card
  shows the count and no score.
- Always shown as a six-month trend with its components and the manager's context notes, never
  a bare number and never alongside other people's scores. Visible to the person, their
  reporting managers and Admins. Only work in workspaces the viewer can see is counted, so a
  manager's view of a report can be lower than the report's own view, and the card says so.
- "Blocked time" is time in any PAUSED status (Blocked and On hold); workflows define statuses
  by category, so we can't tell the two apart reliably in custom workflows.

## D62. Exports and scheduled reports

- An export is an audited request (`report.export`, at most five pending per person). The
  worker builds it with the requester's access at the time it runs, not at the time of the
  request, and the file can be downloaded only by its owner (`report.download`). Files expire
  after 7 days and their contents are erased.
- CSV, XLSX and PDF. The PDF writer is ~200 lines in `src/lib/pdf.ts` (standard fonts, tables
  that run over pages); a PDF library would have been several hundred KB in the worker for
  tables of text.
- Scheduled reports (weekly on Monday or monthly on the 1st, 07:00 in the org timezone) are
  built early because they reuse the same export path. Until an email provider exists they
  arrive as an in-app "Report ready" notification with the download link; the trigger is
  already marked for email.

## D63. Charts

- Hand-written SVG and HTML charts (line, bars, horizontal bars, heatmap; 20 KB of source in
  all, and only the line and bar charts ship to the browser) instead of a chart library, which
  would cost tens of KB gzip on a page that has to stay under 200 KB.
- Colours are tokens: series-1 blue and series-2 orange, a five-step blue ramp for the heatmap,
  with dark-mode steps chosen separately. Every chart has a legend (when it has two series),
  direct labels, a hover or focus tooltip, keyboard access and a table view.

## D64. Theme script and CSP

- The inline script that sets light or dark before first paint was blocked by the
  Content-Security-Policy since the Release 1 hardening (D54), causing a flash of the wrong
  theme and a console error on every page. The layout now passes the request nonce to the
  theme provider.

## D65. Reports at seed scale

- The first load test with reports in it failed every target: an organisation-wide dashboard
  at 100,000 tasks made seven full passes over the tasks table and two over the status
  history (about 1.4 s of database time), and at 10 requests a second those queries took the
  whole connection pool, so every other page queued behind them.
- Open work by status, workload per person and overdue ageing now come from one pass
  (grouping sets); the burnup's starting scope and daily additions from another; paused time
  reads only tasks that were ever paused. A cold organisation dashboard is now about 0.5 s.
  This also fixed overdue counts, which had been capped at 20,000 rows.
- Computed dashboards are cached in Redis for 60 seconds (`KPI_CACHE_SECONDS`), keyed by the
  org, the exact workspaces and people the scope covers, and the filters, never by viewer, so
  two people share an entry only when they would see the same numbers. The page shows the
  time the figures were computed. The integration suite turns the cache off; one test checks
  the sharing rule.
- The scorecard's peer median now counts completions per person in the database instead of
  loading every peer's facts (299 ms to about 60 ms at scale).
- The scale seed closes its days again after adding its data. Before, reports at scale read
  snapshots taken without it, which made the load test far too easy.

## D66. Phase 9 after launch

- The owner decided to build phase 8 (integrations) now and phase 9 after launch. Phase 9's
  items stay in SPEC.md's build order and are not started; known follow-ups for it are listed
  in PHASE_REPORT.md (for example, paging My Tasks).

## D67. Feature flags for Release 2

- Three layers, all needed to turn a feature on: the environment offers it (`FEATURE_FLAGS`,
  a comma list or `*`), an Admin turns it on for the organisation, and a workspace may
  override that (on, off or follow the organisation). Default off everywhere.
- API and calendar feed are organisation-wide only; webhooks, automations, chat posts and
  imports can differ per workspace. Every change is audited (`org.feature`).
- A flag only switches a feature; it never grants access. Turning one off stops new work at
  once: API calls answer `api_disabled`, queued deliveries are skipped, rules stop running,
  calendar links answer 404.
- Organisation-level rows have no workspace (NULL). Postgres treats NULLs as distinct in a
  unique index, so the index is `NULLS NOT DISTINCT` (Postgres 15+), added by hand in its
  own migration because Prisma can't express it; the drift check accepts it.

## D68. Integrations act as a person, minus Restricted workspaces

- Every integration acts with one person's access at the moment it runs: a token's owner, a
  webhook's creator, a rule's owner, a calendar link's owner, an import's requester. Nothing
  is checked once and cached.
- On top of that, an integration never reaches a Restricted workspace unless the Super Admin
  has opened that workspace to that kind of integration (API, webhooks, automations, chat,
  calendar), even for its members (§2.2). This is `Actor.excludedWorkspaceIds`, applied in
  `can()` and `workspaceWhere()`, so every existing query and service enforces it.
- Imports are not in that list: an import is the person creating tasks by hand in bulk, through
  the same service, so it follows their normal access.
- Deactivating a person revokes their tokens and deletes their calendar link; their webhooks
  and rules stop sending (deliveries skipped, runs failed with the reason shown).

## D69. REST API v1

- Personal tokens (`tm_` + 256 random bits) are shown once and stored as SHA-256 (fast hashing
  is safe for random secrets). Scopes: read; read and write. Expiry 7, 30, 90, 365 days or
  none; at most 20 per person; guests can't have them.
- Anything invisible to the owner is 404 with the same body as missing, malformed ids too.
  A visible task the owner can't change is 403. Unknown body fields are refused (422) so a
  typo never silently does nothing.
- Writes take an `Idempotency-Key`: the first response is stored for 24 hours and replayed;
  the same key with a different body is 422, and a key still in flight is 409.
- 600 requests a minute per token (Redis, fail-open like the other limits).
- Every handler goes through the same task and comment services as the app, under a run
  context that audits the change with source API and the token id.
- The OpenAPI 3.1 document is generated in code and served at `/api/v1/openapi.json`; the
  `/developers` page is rendered from the same document, so the two can't disagree.

## D70. Public event names

- Webhooks, chat posts and rules use a small public vocabulary (`task.created`,
  `task.status_changed`, `comment.created`, …), mapped from internal audit actions, so the
  audit log can change without breaking anyone's integration.
- `recordEvent` writes an `integration` outbox row in the same transaction as the audit
  entry, with the change's source and automation depth. The worker's relay hands those rows
  to the webhook fan-out and the rule engine; the outbox's retry and claim logic applies.

## D71. Webhooks, Slack and Teams

- Slack and Teams use incoming-webhook URLs that a workspace manager pastes in, not OAuth
  apps: no app review, no client secrets to hold, and the same delivery path as webhooks. A
  Slack or Teams app with sign-in can come later without changing the event stream.
- URLs and signing secrets are encrypted at rest (AES-256-GCM, key derived from
  `INTEGRATION_SECRET`), because a Slack URL is itself a credential. The audit log stores the
  host only. A deployed web or worker refuses to start without the secret.
- Webhook requests are signed: `X-Webhook-Signature: v1=<hex HMAC-SHA256 of
"<timestamp>.<body>">`, with `X-Webhook-Id` (the same on every retry, for de-duplication)
  and `X-Webhook-Timestamp`.
- Outgoing requests: HTTPS only, no credentials in the URL, no redirects, 10-second timeout,
  and never to a private, loopback, link-local or reserved address. The address check runs in
  the socket's own DNS lookup, so DNS rebinding after the URL was saved is still refused.
- Each delivery is built at send time from what the creator can see then: an invisible task,
  a private manager comment, or a deactivated creator means the delivery is skipped with the
  reason recorded. Retries back off from 1 minute to 12 hours (8 attempts, about a day); a
  hook failing for three days is turned off and the manager sees why.

## D72. Automations

- "When <event>, if <all conditions>, then <up to five actions>". Actions go through the
  normal task services as the rule's owner. Editing a rule makes the editor its owner (the
  editor is told before saving), so a rule never keeps acting for someone who has stopped
  maintaining it. If the owner can no longer manage the workspace, the rule doesn't run.
- Rules may only point at statuses, projects and people in their own workspace.
- Loops: a change made by a rule carries depth + 1; at depth 3 runs are recorded as "stopped
  a loop" instead of acting. Each rule runs at most 60 times a minute. Each (rule, event) pair
  runs once, even if the relay delivers an event twice.
- Each rule is evaluated against the task as it is when the rule runs, so two rules can both
  act on one event. Depth still bounds the chain; the integration test pins this.

## D73. Calendar feed instead of calendar sync

- A personal ICS subscription link (Google Calendar "From URL", Outlook "Subscribe from web",
  Apple Calendar) shows the person's assigned tasks with due dates, from 30 days ago onward.
  It needs no OAuth client, no stored Google or Microsoft tokens, and works with every
  calendar. Two-way sync is not in the spec; this covers "see my deadlines in my calendar".
- Calendar apps can't send headers, so the link is the credential: 256 random bits, stored
  as SHA-256, shown once, replaceable and removable, gone on deactivation, `no-referrer` and
  `noindex`. The settings screen says plainly that anyone with the link sees the titles.

## D74. Imports

- The browser reads the file (CSV, Notion's CSV export, Trello's JSON export) with the same
  pure module the tests use, shows the column, status and people mapping and a preview, and
  sends only the resulting rows. The server re-checks every value: statuses and people must
  belong to the workspace (others are dropped), lengths are capped, at most 2,000 rows.
- The worker creates the tasks as the requester through the normal service, so rules about
  who may create what still apply. Each task is audited (with the import id), but the import
  runs "quiet": no per-row notifications and no webhook or rule events, so 500 rows don't
  flood inboxes or Slack. The requester gets one "Import finished" notification.
- New tasks must start in a not-started or active status, so a row mapped to Done is created
  and then moved through the workflow; if the workflow doesn't allow that move, the task is
  kept in its starting status and the row gets a note.
- Each row's outcome is saved before the next starts, and a job whose worker died resumes
  after five minutes where it stopped. The rows are deleted from the job when it finishes.
- Slash dates (3/12/2026) are refused rather than guessed; ISO dates and Notion's long dates
  are read.

## D75. Bulk work is quiet

- The run context gained `quiet`: still audited, still live on open boards, but `notify()`
  and the integration event are skipped. Only imports use it.

## D76. Attendance: location only at the moment of a punch

- SPEC §0 listed GPS as out of scope. The owner asked (2026-12-10) for attendance that proves
  a person is at the office, so §0 now excludes continuous location tracking and §15 reads the
  location once per punch.
- Alternatives: office network address only (the office line has no fixed address); no
  location at all (anyone could punch from home).

## D77. Attendance: an entrance code and the location, both

- A phone's location can be faked, so it is never the only proof of place. The entrance
  screen shows a code that changes every 30 seconds; a photo of it sent to someone at home
  expires before it can be used.
- The code is a link the phone's own camera opens, so no scanner library and no camera
  permission is needed to read it. Alternative: scanning inside the app (not supported by
  every phone browser).
- Mixed strictness (owner's choice): identity failures and "clearly outside" refuse; weak
  accuracy is accepted and flagged.
- A reading vaguer than 500 m is refused with "try again near a window": without that limit
  a phone 5 km away reporting an accuracy of 6 km would pass as merely weak.
- The "same coordinates" flag needs five identical readings running, more than a day's
  punches: a Wi-Fi position indoors can repeat exactly for a while, a satellite one never does.
- A day still open six hours after its scheduled end is closed as incomplete the next time
  the person punches (and by a job in A4). No clock out is invented.

## D78. Attendance: passkeys on one approved phone, checked on every punch

- `@simplewebauthn/server` and `@simplewebauthn/browser` (MIT), used directly. Better Auth's
  passkey plugin adds a way to sign in; attendance needs a fresh check with user verification
  tied to one punch, which is not a sign-in.
- One approved phone per person, approved by the reporting manager or an Admin, so someone
  who knows a colleague's password cannot register their own phone.
- A photo with every punch for spot checks. Automatic face matching was left out: more
  sensitive data and more ways to refuse an honest person.
- A passkey challenge is stored in the database, lives two minutes and is used once, so a
  captured answer cannot be sent again. The place is checked before the challenge is used
  up, so a refused location does not cost the person a second fingerprint.
- Phones that sync passkeys through the maker's account can hold the same passkey on a second
  device. That cannot be prevented from a web page, so it is recorded on the phone (`synced`)
  for the approver to see, and the photo remains the check on who is holding it.
- Looking at another person's punch photo is written to the audit log.
- A correction never edits a punch. It adds a punch marked as a correction and points the old
  one at it, so the first record is always there to read. The day must still be in order
  after it (in, lunch out, lunch back, out), and days older than 62 days are closed.
- A person's request waits for their reporting manager, else an Admin. A manager's own entry
  for a report takes effect at once, with a reason. Nobody decides their own request or
  reviews their own punch, Super Admin included; another Admin does it.
- A punch rejected in review stays in the record but no longer counts, so the day becomes
  incomplete until a correction replaces it.
- A field permit covers at most 31 days and cannot be granted for days already past (those
  need a correction). A field punch is asked for by the phone; without a permit it is
  refused and never falls back to the office rules.
- The worker runs the attendance jobs every five minutes. Reminders, absences and forgotten
  days only concern people with an approved phone, so nobody is chased or marked absent
  before they have set attendance up. A reminder is sent once a day, within two hours after
  the grace period. Absences are looked for three days back, so a short worker stop leaves
  no gap; a longer one is filled in by corrections.
- A day is marked absent only once it can no longer be clocked into and closed normally
  (the scheduled end plus the auto-close time). Leave and holidays get no row: the schedule
  already says the person was not expected.
- The monthly export is one more kind of report export (same queue, same seven-day link,
  same audit entries), for Admins only. Rejected and replaced punches are left out of it.
- Shared kiosk tablet: left out (owner's choice, own phones only). A manager records the
  punch through a correction when a phone is unavailable.

## D79. Attendance: photos in the database, punches append-only

- Photos are small JPEGs (about 480 px) in their own table with an expiry, like
  `ExportJob.data`: there is no file storage in this app, and the database is already backed
  up and erased with the person. Alternative: object storage (one more service to run).
- A database trigger refuses deletes and changes to who, when and which punch. Corrections
  add a punch and mark the old one superseded, so the original record always remains.
- Corrections copy the timesheet submit and decide pattern rather than the approval engine,
  which needs a task and a workspace.

## D80. Attendance screens

- The server lead built A5 to A7, which are in Obssah's lane; Obssah reviews them and may
  restyle them.
- The entrance code opens `/attendance/punch` in the phone's own browser, so no scanner is
  needed in the app. The camera and the location start as the page opens, because the code is
  good for under a minute; one tap takes the photo, asks for the fingerprint and sends it all.
  Both stop as soon as the punch is recorded.
- Punch photos are never loaded until someone asks for them: looking at another person's
  photo is written to the audit log, so opening a list must not count as looking.
- The privacy notice and the privacy page mention location and photos only where attendance
  is switched on, and then say exactly when they are taken. "Download my data" includes the
  person's attendance.
- The entrance screen is a public page whose address holds its key, like an invitation link:
  a tablet at the door has nobody to sign in. The key is stored as a hash, opens nothing but
  the codes of that one office, and stops when an Admin removes the screen. The page works
  from the server's clock and hides a code once it has stopped working.
- An office's pin is typed or taken from the device's location. There is no map: it would send
  the office's position to an outside map service, for a pin that is set once and that map
  apps already copy in this format.
- `attendanceLunchMin` is not on the rules form, because nothing is calculated from it.

## D81. Speed is measured on a connection that is really slow

- Lighthouse used to load each page at full speed and estimate what 4G would give. On a local
  server that estimate depends on whether a script happens to run before the first paint, and
  it gave 0.7 s or 3 s for the same page. A different page failed CI each time, on code that
  had just passed.
- The check now slows the connection and the processor while the page loads
  (`throttlingMethod: "devtools"`) and measures what happens. 122 page loads on GitHub's
  runners all gave an LCP of 1.55 to 1.69 s. The budgets are unchanged; LCP reads about 1.6 s
  where the estimate said 0.7 s, so it can't be compared with older reports.
- Three runs per page instead of five (D28), because the results now vary by a few percent and
  each run takes longer. The median still decides.
- The new measurement found a real fault: text wrapped again when Inter arrived (layout shift
  0.103 on the API documentation). `next/font` was given both Inter files in one call and took
  the fallback's width from the extended one, which has no a-z. Each file now has its own call,
  and the extended one (85 KB) is fetched only by a page that shows such a letter.

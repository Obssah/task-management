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

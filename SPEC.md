# ROLE AND WORKING RULES
You are a senior full-stack engineer and product designer. Build a production-ready,
Notion-style task management system for [COMPANY], following this spec.
- Work in the phases under "Build Order". A phase is finished only when its exit criteria pass.
  Do not start the next phase before that.
- Where this spec is silent, choose the conventional professional option and record it in
  DECISIONS.md (decision, alternatives, reason). Where two rules here conflict, stop and ask.
- Every permission rule, state-machine rule and time calculation gets an automated test in the
  same phase that implements it.
- Terms: MUST = required. SHOULD = required unless DECISIONS.md records why not.

# 0. SCOPE
- One organization per deployment. Keep `org_id` on every table.
- Web app, fully responsive, installable as a PWA. No native mobile apps.
- Release 1 = phases 0-6. Release 2 = phases 7-9.
- Out of scope: screenshots, keystroke or mouse monitoring, continuous location tracking,
  payroll, invoicing. Location is read only at the moment of an attendance punch (§15).

# TECH STACK (decided; change only with a DECISIONS.md entry)
- Next.js (App Router) + TypeScript (strict) + Tailwind + shadcn/ui; dark/light; responsive
- Three long-running Node processes from one repo: web (Next.js), realtime (Socket.IO with
  Redis adapter), worker (BullMQ on Redis). Not deployable to serverless-only hosting.
- PostgreSQL + Prisma. UUID primary keys everywhere (no sequential ids in URLs).
- ONE authorization module (policy functions: can(user, action, resource)) called by every
  entry point: pages, server actions, REST API, realtime subscribe and publish, jobs, exports,
  search. No entry point writes its own permission check.
- Auth: a maintained library (Auth.js or equivalent). Email/password, Google and Microsoft SSO,
  TOTP 2FA with recovery codes. Never hand-rolled crypto.
- Rich text: Tiptap/ProseMirror, stored as JSON, sanitised on the server.
- Search: PostgreSQL full-text search, permission filter applied inside the query.
- Storage: S3-compatible, private bucket, short-lived signed URLs issued after a permission check.
- Email via a transactional provider behind an interface. Web Push with VAPID keys.
- All instants stored in UTC and displayed in the viewer's timezone. Each user has a timezone,
  locale, week start and working-hours calendar.
- Delivery: GitHub repository, GitHub Actions for CI/CD, pnpm with a committed lockfile,
  Docker images for web, realtime and worker, deployed to a container host chosen in phase 0
  and recorded in DECISIONS.md. Full pipeline in §13.

# UI/UX (design comes first)
## Process
- Phase 0 delivers the design system and the main screens as real, clickable pages running on
  sample data, before any feature is built. [COMPANY] reviews and approves them.
- In every later phase, each new screen is first built with sample data and reviewed, then
  connected to real data. No screen is designed after its back end.
- A component gallery page (every component, every state, light and dark) lives in the app
  for the whole project and is the single reference for how things look.

## Look: clean, professional, modern
- Content first. Calm, neutral surfaces; one accent colour; colour otherwise used only to
  carry meaning (status, priority, warning).
- No decoration: no gradients, glows, illustrations as filler, heavy shadows or oversized
  cards. Separation by spacing and 1px borders. One corner radius, one shadow level for
  floating layers.
- One typeface (Inter, self-hosted), a fixed type scale, 14px base for a dense work tool,
  tabular numerals for all times and numbers.
- Spacing on a 4px grid. Icons from one set (Lucide), one stroke weight.
- All values come from design tokens (CSS variables): colour, spacing, radius, shadow, type,
  motion. Light and dark themes are two token sets, both meeting WCAG AA contrast.
  No hard-coded colours or sizes in components.
- Status and priority are never shown by colour alone: always icon or label too.
- Text: plain language, sentence case, specific error messages that say what to do next.

## Layout
- App shell: collapsible left sidebar (workspaces, projects, favourites, My Tasks, inbox),
  top bar (breadcrumbs, search, mini-timer, notifications, profile), main content.
- A task opens as a side panel over the list (list stays in place) and can expand to a full
  page. Both have their own URL.
- Responsive from 360px: sidebar becomes a drawer, tables become lists, the board becomes one
  swipeable column at a time, touch targets at least 44px.

## Behaviour
- Every screen ships with all five states designed: loading (skeleton in the final layout,
  not a spinner), empty (one sentence and one clear action), error (what happened and Retry),
  no access, and disconnected.
- Visible response to every click or key press within 100 ms. Changes appear at once (§3.3).
- Reversible actions happen immediately with an "Undo" toast. Confirmation dialogs are only
  for irreversible actions.
- Autosave everywhere with a visible "Saved" state. User input is never lost on error or
  navigation.
- Everything reachable by keyboard; visible focus ring; shortcuts listed under "?".
- Motion 150-200 ms, only to explain a change (panel opening, item moving). Honour
  reduced-motion.
- Layout never shifts as data arrives: reserve space for everything that loads late.

## Screens designed and approved in phase 0
App shell, sign-in, task table, board, task detail (panel and full page), My Tasks, inbox with
toast and action popup, mini-timer and timesheet, manager needs-attention inbox, a dashboard,
an admin settings page. Each in light and dark, desktop and mobile.

# 1. ACCESS MODEL
## 1.1 Three separate concepts
- Org role (one per user): Super Admin, Admin, Member, Guest.
- Workspace role (one per membership): Workspace Manager, Member, Viewer.
- Reporting line: each user has at most one reporting manager. "Direct and indirect reports"
  means everyone below them.

## 1.2 What each grants
- Super Admin: everything an Admin can do, plus org settings, Admin appointments and
  restricted-workspace membership. At least one active Super Admin must always exist.
- Admin: users, non-restricted workspaces, roles, time-tracking settings, org reports and audit
  log, all excluding restricted workspaces they are not a member of.
- Workspace Manager: manages that workspace's projects, tasks, members (Private only),
  workflow, manager comments, follow-ups and approvals; sees its activity and reports.
- Reporting manager: sees their reports' timesheets, scorecards and people-level activity;
  approves their time and estimate changes. This does NOT grant access to task content in
  workspaces the manager is not a member of.
- Member: content in Public workspaces and in workspaces where they hold a membership.
- Guest: read-only, only the specific projects they are invited to; never restricted
  workspaces, time data, activity data, reports or the people directory.
- Assignees, watchers and approvers MUST be members of the task's workspace.

## 1.3 Enforcement
- Check on the server for every request, subscription, job and export. Hiding in the UI is
  never a control.
- Deny by default. A new endpoint without a policy fails CI.

## 1.4 Accounts
- Invite-only. Optional email-domain allow-list. No open registration.
- SSO links to an existing account only on a verified, matching email.
- Email verification, password reset, login rate limiting and lockout, session list with
  "sign out everywhere". Admin can require 2FA per role and for restricted-workspace members.

## 1.5 Deactivation (one transaction plus follow-up jobs)
Revoke sessions, API tokens and push subscriptions. Stop any running timer at the deactivation
time. Keep all history. Flag open tasks for reassignment. Re-route pending approvals and
follow-ups to the reporting manager. Pause automations and scheduled reports they own and
notify an Admin. Re-point their direct reports to their own manager. Block if they are the
last Super Admin.

# 2. WORKSPACES, PROJECTS AND RESTRICTED WORKSPACES
Hierarchy: Organization > Workspaces > Projects > Tasks > Subtasks.

## 2.1 Visibility
- Public: every Member can find, open and join. Guests cannot.
- Private: listed for and visible to its members only. Workspace Managers invite.
- Restricted: as Private, plus only a Super Admin changes membership, plus every rule in §2.2
  and §2.3. The Management workspace is a Restricted workspace. More than one may exist.

## 2.2 Restricted workspaces: non-members MUST NOT learn that it or anything in it exists
Applies to every surface below; each has a test:
- Direct URLs and API ids: 404, identical in body and timing class to a missing resource
- Global search, command palette, My Tasks, favourites, recents, Trash, saved views
- People, assignee, mention and share pickers inside it: list members only
- Notifications, emails, digests and push: never sent to non-members
- Realtime: subscription refused; presence not broadcast outside
- Attachments: no signed URL issued
- Links to a restricted item pasted elsewhere: rendered as a plain link, no title or preview
- Dependencies, related tasks, parent/subtask links: cannot cross into or out of a restricted
  workspace
- Reports, KPIs, dashboards, counts and badges: excluded for non-members (see §2.3 for time)
- Org audit log: its entries are visible only to its members and the Super Admin
- Exports, webhooks, API tokens, calendar sync, chat integrations, automations, AI: scoped to
  the caller's access; integrations are off for restricted workspaces unless a Super Admin
  enables each one
- Emails and push from restricted workspaces carry no content ("You have an update in
  [app]"), because delivered messages cannot be recalled

## 2.3 Time on restricted tasks
A member's hours on restricted tasks count in their own timesheet and utilisation. To a
non-member (including their reporting manager) those hours appear as a single line "Restricted
work" with duration only.

## 2.4 Membership changes
Removal takes effect immediately: close realtime subscriptions, invalidate cached data, show
the "access removed" popup (§8.2) and return to home; delete that workspace's items from the
user's notification inbox, favourites and recents; unassign them from its tasks and flag
those for reassignment; stop their timers on its tasks; write the audit entry. The removed
user gets a contentless notice.

## 2.5 Templates
Workspace, project and task templates (e.g. Onboarding, Sprint, Board Meeting Prep). A template
copies structure, never members, time or history.

# 3. TASKS
## 3.1 Fields
Title; rich-text description (headings, checklists, tables, code, embeds, images); status;
priority (Urgent/High/Medium/Low); assignees (several) with exactly ONE accountable assignee;
reporter; watchers; start date; due date (date, optional time; date-only means end of that day
in the workspace timezone); estimate (one per task, see §5.2); labels; attachments; checklist;
subtasks; dependencies (blocked by / blocking, no cycles); related tasks; recurrence;
progress % (derived from subtasks and checklist, or manual; one mode per task).
Custom fields: text, number, select, multi-select, date, person, URL, checkbox.
Release 2: formula fields, evaluated by a safe expression parser, never eval.

## 3.2 Subtasks
Nesting depth limit, default 5, admin-configurable to 10. A subtask lives in its parent's
project. Time is logged on the task it was spent on; parents show "own" and "including
subtasks" totals separately, never double-counted. Deleting a parent moves its whole subtree
to Trash together and restores it together.

## 3.3 Views and productivity
Views (saveable, shareable, filter/sort/group): Table, Board, List, Calendar, Timeline, My
Tasks, Assigned by Me, Overdue, Waiting on Others. A shared view never shows a viewer anything
their own permissions would not. Release 2: dependency arrows on Timeline.
Cmd/Ctrl+K palette, keyboard shortcuts, bulk edit, drag-and-drop, inline edit, duplicate,
archive, Trash with 30-day restore then permanent deletion (attachments purged; time entries
kept and labelled "Deleted task"), full-text search, favourites, recents.
Optimistic UI: changes show at once, roll back with a message on failure, and queue through
disconnections of up to 60 seconds. No offline mode.

## 3.4 Recurrence
Daily / weekly / monthly / custom, computed in the workspace timezone. Default: the next
instance is created on schedule by a job. Option: created when the current one is completed.
Each instance is a fresh copy of the template (subtasks and checklist reset). An unfinished
previous instance stays open and is flagged "previous occurrence still open".

## 3.5 Moving a task between workspaces
Recalculate permissions. Map status by category (§4.1). Keep custom-field values where a field
of the same name and type exists; list the rest for the user to confirm losing. Assignees and
watchers who are not members of the destination are removed, with a warning before the move.
Running timers on it stop. Time-tracking requirement is re-resolved. Moving out of a
restricted workspace needs Super Admin confirmation; moving into one applies §2.4 clean-up
for everyone who loses access.

# 4. TASK WORKFLOW (enforced on the server)
## 4.1 Categories
Every status belongs to exactly one fixed category. All rules, automations and KPIs refer to
categories. Defaults: NOT_STARTED (Backlog, To do), ACTIVE (In progress), REVIEW (In review),
PAUSED (Blocked, On hold), DONE (Done), CANCELLED (Cancelled).
Workspace Managers may rename statuses, add statuses within a category and remove allowed
moves. They cannot add categories, or leave a workspace without one NOT_STARTED, one ACTIVE
and one DONE status.

## 4.2 Default allowed moves
- Backlog → To do, Cancelled
- To do → Backlog, In progress, Blocked, On hold, Cancelled
- In progress → To do, In review, Done (only if review is not required), Blocked, On hold, Cancelled
- In review → In progress (changes requested), Done, Blocked, On hold, Cancelled
- Blocked / On hold → the status it came from (stored), or Cancelled
- Done → To do or In progress = REOPEN: reason required, cycle number +1, time history kept
- Cancelled → Backlog or To do = RESTORE: reason required

## 4.3 Rules
- Entering ACTIVE needs an estimate when time tracking applies to the task (§5.1).
- Entering DONE is refused while it has open "blocked by" dependencies or open required
  subtasks. A Workspace Manager or Admin may override with a mandatory reason.
- Entering DONE from REVIEW may require approval (per workspace: reporter, Workspace Manager,
  or either). The approver cannot be the person who did the work (§7.4).
- Blocked needs a reason and optionally the blocking task or person.
- Entering PAUSED, DONE or CANCELLED stops every running timer on the task.
- An over-estimate task needs an overrun reason before entering REVIEW or DONE (§5.5).
- Refused moves return a specific message. Every move is logged: who, when, from, to, reason.
- Tasks carry a version number. A write with a stale version is refused and the user is shown
  what changed.

# 5. TIME TRACKING
## 5.1 Whether tracking applies
Four settings, most specific wins: Task > User > Workspace > Global.
1. Global default: ON / OFF (a default, not a kill switch)
2. Workspace: ON / OFF / Inherit
3. User: ON / OFF / Inherit
4. Task: Required / Not required / Inherit
Only Admins set 1-3. Only Workspace Managers and Admins set 4. For a task with several
assignees, the workflow rule in §4.3 applies if tracking resolves to ON for the task with any
of its assignees. Admin "Who is tracked" screen shows the resolved result per user and why.
Every change is audited. Where tracking is OFF, users may still log time voluntarily.
Turning tracking OFF keeps all logged data and stops requiring estimates and reasons.

## 5.2 Estimates
One estimate per task, in minutes. The assignee proposes; a Workspace Manager can set or lock
it. Store the baseline (first accepted value) and the current value. After time has been
logged, an assignee's change is a request needing approval; history is kept.

## 5.3 Timers
- Data: time entries are segments (user, task, start, end, source timer|manual, timezone,
  note). A running timer is a segment with no end.
- States per user and task: IDLE → RUNNING; RUNNING → PAUSED; PAUSED → RUNNING;
  RUNNING → STOPPED; PAUSED → STOPPED. Every transition is logged.
- One RUNNING timer per user, enforced by a database unique constraint, so two tabs or
  devices racing cannot both win. Any number of PAUSED timers.
- Starting a timer while another runs shows a confirm popup, then pauses the other.
- The server owns timer state and computes durations from server time only. Clients display
  it and re-sync on focus, reconnect and every 30 seconds.
- Shown on the task, the task card and a persistent mini-timer bar.
- A segment crossing local midnight is allocated to each day at reporting time using the
  timezone stored on the segment; daylight-saving changes use real elapsed time.

## 5.4 Forgotten timers
- Idle = no heartbeat from any of the user's tabs or devices for N minutes (default 15).
- While the app is open, after M minutes of continuous running (default 120) a "Still working
  on X?" popup appears; unanswered for 10 minutes, the timer pauses at the popup time.
- At the end of the user's working day a popup offers "Keep going" or "Stop"; unanswered, it
  pauses. Hard cap of 10 hours per continuous run.
- After any automatic pause the user is asked, on return, to keep or discard the time since
  their last confirmed activity. The choice is logged.

## 5.5 Display and overrun
- Show estimated, logged, remaining (estimate minus logged), % used, and a projected finish
  date from the assignee's working hours and holidays.
- At 80% and 100% of the estimate, notify the accountable assignee and the Workspace Manager,
  once per estimate version. Above 100% remaining is negative and red; the timer keeps running.
- The assignee is prompted for an overrun reason at 100% and may request a new estimate.

## 5.6 Manual entries and timesheets
Manual entry: date, start/end or duration, note. No overlapping entries for one user. No
future entries. Per workspace: approval required yes/no; edits locked after X days.
Timesheets: daily and weekly per user; optional submit and approve flow; an approved period is
locked and changed only by an audited correction. Export CSV and XLSX.

# 6. ACTIVITY AND AUDIT
## 6.1 Activity signals (telemetry, stored separately from the audit log)
- Per task and assignee: last opened (one view event per user and task per 5 minutes at most)
- Per user: last login, last active (heartbeat held in Redis, flushed every few minutes)
- Per task: last update (who, what, when), last time logged
- "Seen by" on tasks and comments
- Staleness flags with configurable thresholds: not opened in X days, no update in X days,
  no time logged in X days. Weekends, holidays and approved leave do not count.
Visible to: Admins, the workspace's managers, and reporting managers for their reports, always
within §2 limits. Each category (view tracking, read receipts, login activity) has its own
admin on/off switch.

## 6.2 Transparency
Onboarding notice and a privacy page state exactly what is recorded and who sees it. Every
user has a "My data" page showing what is recorded about them, with export. Scorecards are
visible to the person they describe.

## 6.3 Audit log
- Records every create, update, delete, field change (old → new), status move, assignment,
  comment, timer event, estimate change, approval, permission and membership change, settings
  change, export, login and logout, with actor, time, source (web/API/automation/system) and,
  for Admins only, IP and device.
- Append-only: the application role has no UPDATE or DELETE on it. A single system job purges
  entries past the retention period and logs each purge. Erasure requests replace the person's
  identity with a pseudonym; rows stay.
- Task History tab: timeline, filter by type. Description version history with restore.
- Org Audit Log for Admins: search, filter, CSV export, subject to §2.2.

# 7. COMMENTS, FOLLOW-UPS, APPROVALS
## 7.1 Comments
Threaded, rich text, @mentions (workspace members only; anything else stays plain text and
notifies no one), attachments, reactions, edit with "edited" marker and history,
resolve/unresolve.

## 7.2 Manager comments
A distinct, visually different type, marked "Visible to assignee" or "Private".
Private: visible to the author, the workspace's managers, the assignees' reporting managers
and Admins with access; never to the task's assignees, whatever roles they hold. Private
comments are excluded from assignee-visible counts, read receipts, search results,
notifications, exports and AI output for anyone who cannot see them.
Note for [COMPANY]: a data-access request from an employee may legally cover private comments
about them. Review before go-live.

## 7.3 Follow-ups and check-ins (one feature)
A manager sets a follow-up on a task: one-off ("now", "Friday 10:00") or recurring ("every
working day 09:30"), in the assignee's timezone. The assignee gets a popup and must answer
with progress %, notes and blockers.
States: Scheduled → Sent → Responded | Missed; Missed → Responded late; any → Cancelled.
A miss (no answer within the response window, default 4 working hours) notifies the requester.
Two consecutive misses escalate one level up the requester's reporting line.
Follow-ups cancel automatically when the task is done or cancelled, and move to the new
accountable assignee on reassignment.

## 7.4 Approvals
For task completion, estimate changes, manual time entries and timesheets. Nobody approves
their own request: it goes to the Workspace Manager or reporting manager, and if that is the
requester, one level up, then to an Admin. Pending approvals older than N days remind, then
escalate. Decisions carry an optional comment and are audited.

## 7.5 Needs-attention inbox for managers
Overdue, blocked, stale, over estimate, missed follow-ups, pending approvals, tasks awaiting
reassignment.

# 8. NOTIFICATIONS
## 8.1 Channels and triggers
Channels: in-app inbox (read/unread, mark all, snooze), popups (§8.2), email, daily or weekly
digest. Triggers: assignment, mention, comment, status move, due soon (24h, 1h), overdue,
follow-up due or missed, estimate 80% and 100%, approval requested or decided, timer
auto-paused, reassignment needed, removal from a workspace.
Delivery: written to an outbox in the same transaction as the event, sent by the worker with
retries and a delivery log. Permission is re-checked at send time. Several events on one task
within 2 minutes collapse into one notification. Read state syncs across devices.
Preferences per user: channel per trigger, quiet hours, digest frequency. Admin sets defaults
and can make some triggers mandatory (approvals, follow-ups, timer warnings).

## 8.2 Popup notifications
Three kinds:
1. Toast (in-app, realtime): bottom-right, title, one line, link to the item, auto-dismiss
   after 6 seconds, pause on hover, max 3 stacked with "+N more", also added to the inbox.
2. Action popup (in-app modal, stays until answered): timer switch confirm, "Still working?",
   end-of-day timer, keep/discard idle time, overrun reason, follow-up reply, access removed,
   edit conflict. Buttons do the action directly.
3. Browser/desktop push (Web Push via service worker): shown when the app is closed or not the
   focused window. Clicking opens the item. Action buttons where the browser supports them.
Rules:
- Ask for browser permission in context (first time a push-worthy event occurs, or from
  Settings), never on first page load. If denied, explain how to enable it and fall back to
  toast plus email.
- One popup per event per user: the focused tab shows the toast; other tabs stay silent
  (coordinate with BroadcastChannel); push is suppressed while any tab is focused.
- Priority: Urgent (follow-up due, timer warnings, approvals waiting on you, access removed)
  may use an action popup and push; Normal uses toast; Low goes to the inbox only.
- Quiet hours suppress push and sound; items wait in the inbox. Optional sound, off by default.
- Restricted-workspace push shows no content on the device ("You have an update").
- Unread Urgent items after 15 minutes fall back to email.
- Expired push subscriptions are removed. iOS needs the PWA installed; say so in Settings.
- Accessible: toasts announced via aria-live, modals trap focus and close on Escape where an
  answer is not mandatory, honour reduced-motion.

# 9. KPIS, REPORTS, PERFORMANCE
Audience: Admin (org, minus restricted workspaces they are not in), Workspace Manager (their
workspaces), reporting manager (their reports), Member (own).
Definitions (all filterable by date range, workspace, project, user, priority, label; compare
with the previous period):
- Completion rate = completed / (completed + still open) among tasks due in the period
- On-time rate = completed on or before due / completed with a due date
- Cycle time = first entry to ACTIVE → DONE, reported with and without PAUSED time
- Lead time = created → DONE. Reopen rate = reopened / completed. Throughput = done per week.
- Estimate accuracy = logged / baseline estimate, on completed tasks with both
- Utilisation = logged hours / scheduled working hours, excluding holidays and leave
- Overrun count and %, blocked time, workload per person, overdue ageing
- Engagement: active days, follow-up response rate and median response time, comment activity
Delivery KPIs credit the accountable assignee; time KPIs credit whoever logged the time.
Scorecard: admin-weighted mix of on-time rate, estimate accuracy, throughput, reopen rate and
responsiveness, shown as a trend with its components, never a bare number or a ranking.
Hidden below a minimum sample (default 5 completed tasks). Manager context notes. Visible to
the person scored.
Charts: burndown/burnup, velocity, workload heatmap, time by project, status distribution,
overdue ageing.
Nightly snapshot in the org timezone. Reports for closed periods read snapshots; a later
correction creates a marked adjustment, not a silent rewrite.
Exports CSV/XLSX/PDF run as audited background jobs with an expiring download link.
Release 2: scheduled emailed reports, billable/non-billable split.

# 10. AUTOMATIONS, INTEGRATIONS, AI (Release 2)
- Rule builder: when [trigger] and [conditions], do [actions]. Rules run with their owner's
  permissions, are loop-protected (max chain depth 3) and rate-limited, and log each run.
- REST API with scoped tokens that never exceed their owner's access; versioned; idempotency
  keys on writes. Webhooks signed with HMAC, retried with backoff.
- Google/Outlook calendar sync, Slack/Teams notifications, CSV import, then Notion/Trello.
- AI assistant, off by default, switch per org and per workspace: summarise a thread, draft
  subtasks, suggest an estimate from similar tasks, weekly summary. It reads only what the
  requesting user can read, never acts without confirmation, and is off for restricted
  workspaces unless a Super Admin enables it. Provider behind an interface.

# 11. ADMIN PANEL
Users (invite, deactivate, role, reporting manager), workspaces and membership, restricted
membership (Super Admin), time-tracking settings with "Who is tracked", working hours,
holidays and leave, workflow editor, staleness thresholds, idle and run-length limits,
tracking-category switches, scorecard weights, notification defaults, 2FA policy, audit log,
retention, branding. Each section ships in the phase that builds its feature.

# 12. NON-FUNCTIONAL
- Security: OWASP Top 10; rate limiting; CSRF and XSS protection; rich text and uploads
  sanitised and scanned, with type and size limits; secrets from the environment only;
  Argon2id password hashing; a permission test for every endpoint and channel.
- Speed, measured at seed scale of 500 users and 100,000 tasks, on a mid-range laptop and a
  mid-range phone on 4G:
  - Server: p95 under 300 ms for reads and 500 ms for writes; no N+1 queries; an index for
    every filter and sort the views offer; cursor pagination.
  - First load: Largest Contentful Paint under 2.0 s, layout shift (CLS) under 0.1, at most
    200 KB of compressed JavaScript on the first screen.
  - In-app navigation: next screen visible in under 300 ms (prefetch on hover and focus,
    client data cache, skeleton shown at once).
  - Interaction: response to input (INP) under 200 ms; typing in the editor and dragging on
    the board never drop below 60 frames per second with 1,000 visible tasks.
  - Search and command palette: results in under 300 ms from the last key press.
  - Required techniques: server rendering with streaming for first data; a client data cache
    (TanStack Query) updated by small realtime patches, not refetches; virtualised lists above
    100 rows; the editor, charts and Timeline loaded only when opened; optimised images; one
    self-hosted font; permission lookups cached in Redis and invalidated the moment membership
    changes (§2.4 still applies immediately).
  - These budgets are checked in CI (§13.2). A broken budget fails the build, the same as a
    failing test.
- Concurrency: version field on tasks, realtime conflict notice, idempotent jobs.
- Accessibility: WCAG 2.1 AA, full keyboard use.
- Reliability: migrations, seed data, automated backups with a tested restore, error
  tracking, structured logs, health checks for web, realtime, worker, database and Redis.
- Tests: unit (both state machines, permission matrix, time-tracking precedence, time maths
  including midnight and daylight-saving), integration (API), end-to-end (main flows).
  All of them run in the CI pipeline (§13).

# 13. CI/CD AND RELEASES
## 13.1 Repository rules
- One repository. Trunk-based: short-lived branches merged into `main` by pull request.
- `main` is protected: no direct pushes, every required CI check green, at least one approving
  review, branch up to date before merge. Squash merge with Conventional Commit titles.
- CODEOWNERS: changes to the policy module, migrations, the audit-log writer and CI config
  need review from a named owner.
- Lockfile committed; CI installs with the lockfile only (pnpm --frozen-lockfile).

## 13.2 CI: runs on every pull request and every push to `main`
Jobs run in parallel with dependency and build caching. Target: under 15 minutes. Every job
below is a required check.
1. Static: lint, format check, TypeScript typecheck.
2. Unit tests, with a coverage floor on the policy module, both state machines and time maths
   (default 90% lines there; the floor may rise, never fall, without a DECISIONS.md entry).
3. Policy coverage: every route, server action, realtime channel and job is registered with a
   policy; an unregistered entry point fails the build (§1.3).
4. Database: apply all migrations to an empty PostgreSQL; check the Prisma schema has no drift
   from the migrations; a migration that drops or renames a column or table fails unless the
   pull request carries an "approved-destructive-migration" label (see §13.4).
5. Integration tests against real PostgreSQL and Redis service containers.
6. End-to-end tests (Playwright) against the production build with the three processes
   running and seed data loaded, including the two-tab popup and restricted-surface tests.
7. Speed budgets: Lighthouse CI on the phase screens (LCP, CLS, JavaScript size) and an API
   timing test at seed scale (§12). Results posted on the pull request.
8. Accessibility: axe checks on the component gallery and every phase screen; violations fail.
9. Security: dependency vulnerability audit (high or critical fails), secret scanning,
   static analysis (CodeQL), licence allow-list check.
10. Build: one Docker image each for web, realtime and worker, tagged with the commit SHA,
   with an SBOM and an image vulnerability scan.
Flaky tests are quarantined with a linked issue and fixed within a week; never silently
retried until green.

## 13.3 Environments and promotion
- Images are built once per commit and promoted unchanged: preview → staging → production.
  Never rebuilt per environment. Configuration comes from environment variables and secrets.
- Preview (per pull request, SHOULD): ephemeral deployment with its own database and seed
  data, link posted on the pull request, destroyed on merge or close. Used for UI review.
- Staging: deployed automatically on every merge to `main`; seeded at full seed scale;
  production-like configuration.
- Production: deployed only from a tagged release (semver, e.g. v1.4.0) of a commit that is
  already green on staging, after manual approval in a protected GitHub environment.
- Secrets live in GitHub environment secrets and the host's secret store, never in the
  repository. CI authenticates to the cloud with short-lived OIDC credentials, least privilege,
  separate per environment. Production secrets are not readable from pull-request workflows.

## 13.4 Deploy procedure (automated, same for staging and production)
1. Take a database backup (production) and record its id in the deploy log.
2. Run migrations as a separate one-off job before new code starts. Migrations follow
   expand-then-contract: a release only adds; removals ship in a later release once no running
   code uses the old shape. So the previous image always works against the new schema.
3. Rolling, zero-downtime rollout. New instances receive traffic only after their health
   checks pass. Realtime instances drain gracefully (clients reconnect and re-sync, §5.3).
   Workers stop taking new jobs and finish or re-queue running ones (jobs are idempotent).
4. Post-deploy smoke tests: sign in as a seed user, open a task, start and stop a timer,
   receive a realtime event, check a restricted task returns 404 for a non-member.
5. Automatic rollback to the previous image if health checks or smoke tests fail, or the error
   rate rises above the threshold in the first 15 minutes. Manual rollback is one action:
   redeploy the previous tag.
Every deploy is recorded: who, what version, when, result. The deploy pipeline notifies the
team channel on success and failure.

## 13.5 Feature flags
Release 2 features and risky changes ship behind server-side flags, default off, controllable
per environment and per workspace. Flag checks never bypass the policy module. Remove a flag
within two releases of turning it on everywhere.

## 13.6 Scheduled pipelines
- Nightly on staging: full end-to-end suite and a load test at seed scale; failures open an
  issue automatically.
- Weekly: restore the latest production backup into an isolated environment, run migrations
  and smoke tests against it, then destroy it. A failed restore is a release blocker.
- Dependency updates by an update bot (Renovate or Dependabot), grouped weekly; patch updates
  auto-merge only when every check is green.

## 13.7 Releases
Changelog and release notes generated from Conventional Commits on each tag. Each release
lists its migrations and any manual steps (there should be none).

# 14. EDGE CASES (each needs a test)
- Removed from a restricted workspace while viewing a task → §2.4
- Deactivated with a timer running → §1.5
- Two tabs or devices start timers at once → one wins, the other shows the confirm popup
- Timer across midnight, timezone change or daylight-saving change → §5.3
- Estimate changed after time logged → thresholds recalculated, alerts re-armed, baseline kept
- Task moved between workspaces → §3.5
- Reassigned task → logged time stays with the person who logged it; follow-ups move
- Parent deleted with subtasks → §3.2
- Circular dependency or circular parent → refused
- Recurring task with open subtasks → §3.4
- Mention of a non-member typed or pasted → plain text, no notification
- Time tracking switched off mid-task → §5.1
- Approver is the requester, or deactivated → §7.4
- Reporting manager without workspace membership → people data only, §1.2 and §2.3
- Last Super Admin tries to leave, demote or deactivate → refused
- Follow-up due during the assignee's leave or quiet hours → deferred to next working time
- Push permission denied or subscription expired → §8.2 fallbacks
- Trash restore after the parent or project was permanently deleted → restore to project root
  or refuse with a message
- Stale-version write → §4.3
- Deploy while users hold running timers and open realtime connections → timers unaffected,
  clients reconnect and re-sync (§13.4)
- Rollback to the previous image after a migration ran → previous image still works (§13.4)

# 15. ATTENDANCE (after launch; behind the `attendance` feature flag)
Signing in works from anywhere. Being at work is recorded only by an attendance punch, and a
punch is accepted only when it proves the person, the place and the time.

## 15.1 Punches
- Four punches a day, in this order: clock in, lunch out, lunch back, clock out. Lunch is
  optional: clock out is allowed straight after clock in. The server enforces the order.
- The time of a punch is the server's clock. The client never sends a time.
- Punches are append-only: no update of who, when or which punch, and no delete, for anyone
  including Admins (enforced in the database). A correction adds a new punch and marks the old
  one superseded (§15.6).
- Each punch stores: server time, office, latitude, longitude, accuracy, distance from the
  office pin, device, IP address, user agent, check results, flags and a photo.
- A day belongs to the local date of its clock in, in the person's timezone, so a shift that
  crosses midnight is one day.

## 15.2 Proving the place
- An Admin sets each office's pin (latitude, longitude) and radius in metres.
- Entrance code: a screen at the office entrance shows a QR code that changes every 30
  seconds. It holds a link to the punch page with the office and a short code. The code is
  derived on the server from a per-office secret and the 30-second step; the secret never
  leaves the server. The current and the previous code are accepted, nothing older.
- The entrance screen is paired by an Admin with a one-time link, signs in with its own token,
  can show codes and nothing else, and can be revoked.
- Location: the phone reports its position and accuracy with the punch.
  - Clearly outside (distance minus accuracy is more than the radius) → refused.
  - Accuracy worse than the organisation's limit (default 100 m) → accepted and flagged.
- All four punches need both the entrance code and the location.

## 15.3 Proving the person
- Attendance phone: each person registers one phone by creating a passkey on it while signed
  in. It stays pending until their reporting manager or an Admin approves it. A replacement
  goes through the same approval and revokes the old phone.
- Every punch needs a passkey check with user verification (the phone's fingerprint, face or
  screen lock) on the approved phone. A password or a session alone can never punch.
- Every punch needs a photo taken by the front camera at that moment (no gallery). The
  reviewer sees it beside the person's earlier photos. No automatic face matching.
- Refused when: no approved phone, passkey check fails, or no photo.

## 15.4 Field work
- A reporting manager or an Admin grants a field permit for a date range, with a reason.
- On a permitted day the person may punch away from the office: passkey and photo are still
  required and the location is recorded, but the entrance code and the office radius are not
  checked. These punches are marked as field punches.

## 15.5 Rules and calculation
- The schedule is the person's working days and hours (§0 defaults) with organisation
  holidays and leave. Organisation rules: grace period (default 10 minutes), lunch length
  (default 60 minutes), longest lunch before it is flagged, accuracy limit, photo retention.
- Per day: late minutes (after the grace period), early-leave minutes, lunch minutes, worked
  minutes (lunch excluded), overtime minutes; state open, complete, incomplete, absent, leave
  or holiday.
- No clock out by a set time after the scheduled end → the day is closed as incomplete and the
  person is asked for a correction. A working day with no punch, no leave and no permit →
  absent.

## 15.6 Corrections and review
- A person asks to add or change a punch with a time and a reason; their reporting manager
  (else Admins) approves or rejects with a comment. Nobody approves their own.
- A manager may record a punch for a report (phone lost, dead battery) the same way, with a
  reason.
- Flags never block: weak accuracy, the same coordinates on many punches, impossible travel
  between punches, a punch far outside the schedule, a long lunch. Flagged punches wait in a
  review list for the manager, who accepts or rejects them; a rejected punch does not count.
- Every punch, approval, correction, permit and phone change is in the audit log (§6.3).

## 15.7 Who sees what
- A person: their own punches, photos, days and requests.
- A reporting manager: the same for their direct reports, a live board (in, at lunch, out,
  late, absent, field), the review list and approvals.
- Admins: everyone, plus offices, rules, entrance screens and the monthly export
  (CSV, XLSX, PDF).
- Guests have no attendance.

## 15.8 Notifications
Reminder to clock in (after the grace period on a working day), missing clock out, a flagged
punch (to the manager), correction requested and decided, phone waiting for approval and
decided. All respect quiet hours (§8).

## 15.9 Privacy
- Location is read only when a punch is made. No tracking between punches.
- Photos are visible to the person, their reporting manager and Admins only, are deleted after
  the retention period (default 90 days) and are removed on erasure.
- A notice explaining what is recorded and who sees it is accepted before the first punch.

## 15.10 Edge cases (each needs a test)
- Two punches sent at once → one is recorded.
- Entrance code older than one step, or for another office → refused.
- Punch across midnight, timezone change or daylight-saving change → one day, correct minutes.
- Phone revoked or replaced during the day → the next punch needs the approved phone.
- Manager is the requester of a correction → goes to Admins.
- Person deactivated with an open day → day closed as incomplete.
- Holiday or leave day with punches → punches kept, day counted as worked.
- Photo expired → the punch remains, the photo is gone.

# BUILD ORDER
Each phase starts with its screens built on sample data and reviewed, and ends with: all CI
checks green (tests, speed budgets, accessibility, security), migrations clean, seed updated,
deployed to staging by the pipeline, docs updated, and a short PHASE_REPORT.md of what was
built and what was decided.
0. Design and foundations.
   a. Design: tokens, component gallery, and the phase-0 screens from the UI/UX section as
      clickable pages on sample data, light and dark, desktop and mobile.
      Exit: [COMPANY] approves the screens; accessibility and speed budgets pass on them.
   b. Foundations: repo with branch protection, the full CI pipeline (§13.2), Docker images,
      staging and production environments with the deploy procedure (§13.4), preview
      deployments, database, Redis, three processes, error tracking, audit-log writer,
      outbox, job queue, realtime gateway with authenticated channels.
      Exit: health checks pass; an audited event travels to a subscribed client; a merged
      change reaches staging automatically and production through an approved tag; a
      rollback has been rehearsed on staging.
1. Auth and access: accounts (§1.4), org and workspace roles, reporting line, policy module,
   workspaces, projects, visibility including Restricted at model level, admin users screen.
   Exit: permission matrix tests pass for every role and visibility.
2. Tasks: fields, subtasks, workflow (§4), views, search, Trash, custom fields, templates,
   recurrence, optimistic UI, version conflicts.
   Exit: workflow tests pass; search and views obey permissions.
3. Restricted workspaces end to end: every surface in §2.2, membership changes (§2.4), moves.
   Exit: one test per listed surface, run as a non-member, all return nothing.
4. Collaboration: comments, mentions, manager comments, follow-ups, approvals, notifications,
   popups and push (§8), needs-attention inbox.
   Exit: popup rules tested across two tabs and a closed app; private comments invisible to
   assignees on every surface.
5. Time tracking: precedence, estimates, timers, forgotten-timer handling, overrun, manual
   entries, timesheets.
   Exit: timer state machine, concurrency and time-maths tests pass.
6. Activity and audit UI: signals, staleness, History tab, org audit log, retention job,
   "My data" page, privacy notice.
   RELEASE 1: security review, accessibility check, load test at seed scale, backup restore,
   production deploy of tag v1.0.0 through the pipeline.
7. KPIs, dashboards, scorecards, snapshots, exports, scheduled reports.
8. API tokens, webhooks, integrations, imports, automations.
9. AI assistant, formula fields, Timeline dependency arrows, polish.

# DELIVERABLES
Working app; schema with ERD; seed data with a demo user for every org role and workspace
role, a reporting line three levels deep and one restricted workspace; README (setup,
environment variables, running the three processes); SPEC.md (this file); DECISIONS.md; API
documentation; the test suite; CI/CD pipeline definitions (.github/workflows) and Dockerfiles;
an operations runbook (deploy, rollback, backup, restore, key rotation, incident response).

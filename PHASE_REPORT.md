# Phase report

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

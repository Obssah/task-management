# Phase report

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
| Phase-0 screens approved by [COMPANY]                                      | **Waiting for review**                              |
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

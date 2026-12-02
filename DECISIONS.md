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

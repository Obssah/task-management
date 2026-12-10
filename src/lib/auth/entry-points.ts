/**
 * Registry of every entry point and the policy that guards it (SPEC.md §1.3, §13.2 check 3).
 * A route file, server action module or realtime handler that is not listed here fails CI.
 *
 * - "public": reachable signed out. Only health, sign-in and account-recovery screens.
 * - "token": reachable signed out, but only with a valid single-use token (invitations).
 * - "session": any signed-in user, acting only on their own account.
 * - "sample-data": phase-0 design screen behind sign-in; must move to a real policy when wired.
 * - { policy }: the policy function(s) applied.
 */
export type Guard = "public" | "token" | "session" | "sample-data" | { policy: string };

export const ENTRY_POINTS: Record<string, Guard> = {
  "src/app/page.tsx": "public",
  "src/app/sign-in/page.tsx": "public",
  "src/app/forgot-password/page.tsx": "public",
  "src/app/reset-password/page.tsx": "public",
  "src/app/api/health/route.ts": "public",
  // REST API v1 (§10): bearer token → owner's access at request time (integrationUser: minus
  // Restricted workspaces not opened to the API) + token scopes; every handler goes through
  // the task/comment services or taskWhere/projectWhere/workspaceWhere; invisible → 404.
  "src/app/api/v1/[...path]/route.ts": "token",
  // Calendar feed (§10): secret link (SHA-256 stored) → owner's access now, assigned tasks only,
  // Restricted workspaces excluded unless opened to calendars; calendar flag; unknown → 404.
  "src/app/api/calendar/[token]/route.ts": "token",
  // Better Auth endpoints: each enforces its own session/token checks; sign-up is disabled.
  "src/app/api/auth/[...all]/route.ts": "public",
  "src/app/invite/[token]/page.tsx": "token",
  "src/app/invite/[token]/actions.ts": "token",
  "src/app/(app)/settings/security/page.tsx": "session",
  "src/app/(app)/settings/security/actions.ts": "session",
  // Own tokens only; the token service checks the api flag, role, scopes and limits.
  "src/app/(app)/settings/developer/page.tsx": "session",
  "src/app/(app)/settings/developer/actions.ts": "session",
  // Generated from the OpenAPI document; no data, any signed-in user.
  "src/app/(app)/developers/page.tsx": "session",
  "src/app/(app)/my-tasks/page.tsx": { policy: "taskWhere(actor) + assignee = self" },
  "src/app/(app)/projects/[projectId]/page.tsx": {
    policy: "projectWhere(actor) → 404; taskWhere(actor)",
  },
  "src/app/(app)/tasks/[taskId]/page.tsx": { policy: "taskWhere(actor) → 404" },
  "src/app/(app)/projects/[projectId]/import/page.tsx": {
    policy: "importContext: projectWhere(actor) + can(task.create) else 404",
  },
  "src/app/(app)/projects/[projectId]/import/actions.ts": {
    policy:
      "startImport: projectWhere + can(task.create) + imports flag; rows re-validated; worker creates via task service as the requester",
  },
  "src/app/(app)/trash/page.tsx": { policy: "taskWhere(actor), trashed only" },
  "src/app/(app)/workspaces/[workspaceId]/settings/integrations/page.tsx": {
    policy: "listHooks/listAutomations: can(workspace.manage) else 404",
  },
  "src/app/(app)/workspaces/[workspaceId]/settings/integrations/actions.ts": {
    policy:
      "webhooks/automations services: can(workspace.manage) + feature flag + Restricted opening; deliveries and runs re-check the creator/owner",
  },
  "src/app/(app)/workspaces/[workspaceId]/settings/page.tsx": {
    policy: "can(workspace.manage) else 404",
  },
  "src/app/actions/search.ts": { policy: "taskWhere(actor)" },
  "src/app/api/realtime-token/route.ts": "session",
  "src/app/actions/tasks.ts": {
    policy: "service: taskWhere(actor) + can(task.edit|task.create|workspace.manage) per call",
  },
  "src/app/actions/collab.ts": {
    policy:
      "service: taskWhere + commentWhere(actor) + can(task.comment|writeManagerComment|manageFollowUps); inbox rows re-checked; approvals: approverIds, never requester",
  },
  "src/app/api/push/route.ts": "session",
  // Attendance (§15): attendance flag, no Guests, own punches only; the entrance code and
  // the office radius are checked by the punch service, the time is the server's.
  "src/app/api/attendance/route.ts": {
    policy:
      "identityGate (flag, not Guest, notice) + own day only; punch: approved phone's passkey + photo + entrance code + geofence",
  },
  // Entrance screen: pairing token (SHA-256 stored) → current code of its office only;
  // revoked, archived or flag off → 404.
  "src/app/api/attendance/display/route.ts": "token",
  // Only a shell: it asks the route above for codes with the token in its address.
  "src/app/display/[token]/page.tsx": "token",
  "src/app/(app)/admin/attendance-actions.ts": {
    policy: "offices and rules services: attendanceGate + Admin, same organisation; audited",
  },
  // Own attendance phone only: notice, passkey registration (stays pending until the
  // reporting manager or an Admin approves it through the device service).
  "src/app/api/attendance/device/route.ts": "session",
  "src/app/api/attendance/photo/[punchId]/route.ts": {
    policy: "punchPhoto: canViewAttendance (self, reporting manager, Admin) else 404; audited",
  },
  // Own attendance screens (§15.7): attendance flag and not a Guest, else 404; own rows only.
  "src/app/(app)/attendance/page.tsx": {
    policy: "myAttendance (attendanceGate, else 404): own day, month, requests and permits",
  },
  "src/app/(app)/attendance/phone/page.tsx": { policy: "myAttendance (attendanceGate, else 404)" },
  "src/app/(app)/attendance/punch/page.tsx": { policy: "myAttendance (attendanceGate, else 404)" },
  // Managers' side (§15.4, §15.6, §15.7): every service call re-checks canManageAttendance
  // (reporting manager or Admin, same organisation) and never lets a person decide their own.
  "src/app/(app)/attendance/team/page.tsx": {
    policy: "attendanceAccess.manages else 404; managedPeople: direct reports, or all for Admins",
  },
  "src/app/(app)/attendance/team/[userId]/page.tsx": {
    policy: "managedPeople must hold the person, else 404; phones: canManageAttendance",
  },
  "src/app/(app)/attendance/review/page.tsx": {
    policy: "attendanceAccess.manages else 404; reviewQueue: managedPeople only, never own punches",
  },
  "src/app/api/attendance/corrections/route.ts": {
    policy:
      "own requests; record/decide: canManageAttendance, never own; unknown or foreign id → 404",
  },
  "src/app/api/attendance/permits/route.ts": {
    policy: "own permits + managedPeople; grant/revoke: canManageAttendance, own only Super Admin",
  },
  "src/app/api/attendance/review/route.ts": {
    policy: "managedPeople only; punch review and phone decisions: canManageAttendance, never own",
  },
  "src/app/api/attendance/board/route.ts": {
    policy: "managedPeople: direct reports, or everyone for Admins",
  },
  "src/app/api/attendance/record/route.ts": {
    policy: "canViewAttendance (self, reporting manager, Admin) else 404",
  },
  "src/app/actions/time.ts": {
    policy:
      "service: taskWhere(actor) + can(task.trackTime|task.correctTime|task.setTrackingOverride); timers and entries own-only unless correcting; timesheets: self, reporting manager or Admin, restricted tasks merged",
  },
  "src/app/api/timers/route.ts": "session",
  "src/app/api/tasks/[taskId]/history/route.ts": {
    policy:
      "taskWhere(actor) → 404; comment rows filtered by commentWhere(actor); IP/device Admins only",
  },
  "src/app/api/tasks/[taskId]/activity/route.ts": {
    policy: "taskWhere(actor) + can(task.viewActivity) → 404; org category switches",
  },
  "src/app/api/tasks/[taskId]/description-history/route.ts": { policy: "taskWhere(actor) → 404" },
  "src/app/api/admin/audit/export/route.ts": {
    policy: "auditScope(user): Admins, minus restricted workspaces they are not in → 404",
  },
  "src/app/api/me/export/route.ts": "session",
  "src/app/actions/activity.ts": {
    policy: "restore: updateTask (taskWhere + can(task.edit)); privacy notice: session (self)",
  },
  "src/app/(app)/settings/my-data/page.tsx": "session",
  "src/app/privacy/page.tsx": "public",
  "src/app/api/tasks/[taskId]/time/route.ts": { policy: "taskWhere(actor) → 404" },
  "src/app/api/timesheet/export/route.ts": {
    policy: "getWeek: self, reporting manager or Admin; restricted tasks merged (§2.3)",
  },
  "src/app/(app)/inbox/page.tsx": {
    policy: "own notifications, each re-checked (taskWhere, commentWhere)",
  },
  "src/app/(app)/settings/notifications/page.tsx": "session",
  "src/app/(app)/gallery/page.tsx": "sample-data",
  "src/app/(app)/timesheet/page.tsx": {
    policy: "getWeek: self, reporting manager or Admin; restricted tasks merged (§2.3)",
  },
  "src/app/(app)/attention/page.tsx": {
    policy: "taskWhere(actor) ∩ (managed workspaces ∪ reports' tasks); approvals waiting on self",
  },
  "src/app/(app)/dashboard/page.tsx": {
    policy:
      "kpi scope: Admin org (workspaceWhere), managed workspaces, direct reports, self; filters checked against scope; aggregates only; restricted time as one line (§2.3)",
  },
  "src/app/(app)/scorecard/page.tsx": {
    policy:
      "canSeeScorecard: self, reporting manager, managing workspace Manager, Admin → 404; facts in workspaceWhere(actor)",
  },
  "src/app/actions/reports.ts": {
    policy:
      "exports/schedules: own, rate-limited, built with the owner's access at run time; notes: canNoteScorecard; settings: Admin",
  },
  "src/app/api/exports/route.ts": "session",
  "src/app/api/exports/[exportId]/route.ts": {
    policy: "owner only → 404; expired → 410; download audited",
  },
  "src/app/(app)/admin/page.tsx": {
    policy: "orgRole ADMIN | SUPER_ADMIN else 404; workspaceWhere(actor) unless Super Admin",
  },
  "src/app/(app)/admin/actions.ts": {
    policy:
      "admin-policy (canInvite/canChangeRole/canDeactivate/canSetManager) + can(workspace.manageMembers); activity settings and leave: Admins; erasure: Super Admin; audit paging: auditScope(user); feature flags: Admins (Restricted workspaces they can see); Restricted openings: Super Admin",
  },
  "src/server/realtime-server.ts": {
    policy: "realtime.connect (token) + subscribe denied by default",
  },
};

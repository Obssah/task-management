"use server";

import type { OrgRole, WorkspaceRole, WorkspaceVisibility } from "@prisma/client";
import { revalidatePath } from "next/cache";
import * as admin from "@/server/admin";
import { listAuditLog } from "@/server/audit-log";
import * as privacy from "@/server/privacy";
import * as tracking from "@/server/time/tracking";
import * as integrations from "@/server/integrations/settings";
import { requireUserForAction } from "@/server/session";

const ORG_ROLES: OrgRole[] = ["SUPER_ADMIN", "ADMIN", "MEMBER", "GUEST"];
const WS_ROLES: WorkspaceRole[] = ["MANAGER", "MEMBER", "VIEWER"];
const VISIBILITIES: WorkspaceVisibility[] = ["PUBLIC", "PRIVATE", "RESTRICTED"];

type Out<T = object> = admin.Result<T>;

/** Validate enums, run, turn unexpected failures into a readable message, refresh the page. */
async function run<T extends object>(fn: () => Promise<Out<T>>): Promise<Out<T>> {
  try {
    const r = await fn();
    if (r.ok) revalidatePath("/admin");
    return r;
  } catch (e) {
    const msg =
      e instanceof Error && e.message === "last super admin"
        ? "There must always be at least one active Super Admin."
        : "That didn’t work. Refresh the page and try again.";
    return { ok: false, error: msg };
  }
}

const oneOf = <T extends string>(v: unknown, list: readonly T[]): T => {
  if (!list.includes(v as T)) throw new Error("invalid input");
  return v as T;
};

export async function inviteAction(input: {
  email: string;
  name: string;
  orgRole: string;
  reportingManagerId: string | null;
}) {
  const user = await requireUserForAction();
  return run(() =>
    admin.inviteUser(
      user,
      {
        email: String(input.email),
        name: String(input.name),
        orgRole: oneOf(input.orgRole, ORG_ROLES),
        reportingManagerId: input.reportingManagerId || null,
      },
      process.env.APP_URL ?? "http://localhost:3000",
    ),
  );
}

export async function revokeInvitationAction(id: string) {
  const user = await requireUserForAction();
  return run(() => admin.revokeInvitation(user, String(id)));
}

export async function changeRoleAction(userId: string, role: string) {
  const user = await requireUserForAction();
  return run(() => admin.changeRole(user, String(userId), oneOf(role, ORG_ROLES)));
}

export async function setManagerAction(userId: string, managerId: string | null) {
  const user = await requireUserForAction();
  return run(() => admin.setManager(user, String(userId), managerId ? String(managerId) : null));
}

export async function deactivateAction(userId: string) {
  const user = await requireUserForAction();
  return run(() => admin.deactivateUser(user, String(userId)));
}

export async function reactivateAction(userId: string) {
  const user = await requireUserForAction();
  return run(() => admin.reactivateUser(user, String(userId)));
}

export async function createWorkspaceAction(name: string, visibility: string) {
  const user = await requireUserForAction();
  return run(() => admin.createWorkspace(user, String(name), oneOf(visibility, VISIBILITIES)));
}

export async function addMemberAction(workspaceId: string, userId: string, role: string) {
  const user = await requireUserForAction();
  return run(() =>
    admin.addMember(user, String(workspaceId), String(userId), oneOf(role, WS_ROLES)),
  );
}

export async function changeMemberRoleAction(workspaceId: string, userId: string, role: string) {
  const user = await requireUserForAction();
  return run(() =>
    admin.changeMemberRole(user, String(workspaceId), String(userId), oneOf(role, WS_ROLES)),
  );
}

export async function removeMemberAction(workspaceId: string, userId: string) {
  const user = await requireUserForAction();
  return run(() => admin.removeMember(user, String(workspaceId), String(userId)));
}

export async function updateSecurityAction(input: {
  allowedEmailDomains: string[];
  require2faRoles: string[];
  require2faRestricted: boolean;
}) {
  const user = await requireUserForAction();
  return run(() =>
    admin.updateSecuritySettings(user, {
      allowedEmailDomains: (input.allowedEmailDomains ?? []).map(String),
      require2faRoles: (input.require2faRoles ?? []).map((r) => oneOf(r, ORG_ROLES)),
      require2faRestricted: Boolean(input.require2faRestricted),
    }),
  );
}

// ---------------------------------------------------------------- time tracking (§5.1, §5.4)

export async function whoIsTrackedAction(workspaceId: string) {
  return tracking.whoIsTracked(await requireUserForAction(), String(workspaceId ?? ""));
}

export async function setTrackingAction(input: {
  scope: "global" | "workspace" | "user";
  id?: string;
  value: string;
}) {
  const user = await requireUserForAction();
  return run(() =>
    tracking.setTracking(user, {
      scope: oneOf(input?.scope, ["global", "workspace", "user"] as const),
      id: input?.id ? String(input.id) : undefined,
      value: String(input?.value ?? ""),
    }),
  );
}

export async function saveTimeRulesAction(input: {
  idleMinutes?: number;
  longRunMinutes?: number;
  maxRunMinutes?: number;
  timesheetApproval?: boolean;
  holidays?: { date: string; name: string }[];
}) {
  const user = await requireUserForAction();
  const n = (v: unknown) => (v === undefined ? undefined : Number(v));
  return run(() =>
    tracking.saveTimeRules(user, {
      idleMinutes: n(input?.idleMinutes),
      longRunMinutes: n(input?.longRunMinutes),
      maxRunMinutes: n(input?.maxRunMinutes),
      timesheetApproval:
        input?.timesheetApproval === undefined ? undefined : input.timesheetApproval === true,
      holidays: Array.isArray(input?.holidays)
        ? input.holidays.map((h) => ({ date: String(h?.date ?? ""), name: String(h?.name ?? "") }))
        : undefined,
    }),
  );
}

// ---------------------------------------------------------------- activity and audit (§6)

export async function saveActivitySettingsAction(input: Record<string, unknown>) {
  const user = await requireUserForAction();
  const b = (v: unknown) => (v === undefined ? undefined : v === true);
  const d = (v: unknown) =>
    v === undefined ? undefined : v === null || v === "" ? null : Number(v);
  const n = (v: unknown) => (v === undefined ? undefined : Number(v));
  return run(() =>
    privacy.saveActivitySettings(user, {
      viewTracking: b(input?.viewTracking),
      readReceipts: b(input?.readReceipts),
      loginActivity: b(input?.loginActivity),
      staleNotOpenedDays: d(input?.staleNotOpenedDays),
      staleNoUpdateDays: d(input?.staleNoUpdateDays),
      staleNoTimeDays: d(input?.staleNoTimeDays),
      auditRetentionDays: n(input?.auditRetentionDays),
      activityRetentionDays: n(input?.activityRetentionDays),
    }),
  );
}

export async function addLeaveAction(input: {
  userId: string;
  start: string;
  end: string;
  note?: string;
}) {
  const user = await requireUserForAction();
  return run(() =>
    privacy.addLeave(user, {
      userId: String(input?.userId ?? ""),
      start: String(input?.start ?? ""),
      end: String(input?.end ?? ""),
      note: input?.note ? String(input.note) : undefined,
    }),
  );
}

export async function removeLeaveAction(id: string) {
  const user = await requireUserForAction();
  return run(() => privacy.removeLeave(user, String(id ?? "")));
}

export async function erasePersonAction(userId: string) {
  const user = await requireUserForAction();
  return run(() => privacy.erasePerson(user, String(userId ?? "")));
}

/** "Load more" on the audit log screen; same scope and filters as the page. */
export async function moreAuditAction(filter: Record<string, string | undefined>, before: string) {
  const user = await requireUserForAction();
  const s = (v: unknown) => (typeof v === "string" && v ? v : undefined);
  return listAuditLog(user, {
    q: s(filter?.q),
    actorId: s(filter?.actor),
    action: s(filter?.action),
    entityType: s(filter?.type),
    source: s(filter?.source),
    from: s(filter?.from),
    to: s(filter?.to),
    before: String(before ?? ""),
    limit: 100,
  });
}

// Phase 8: Admin → Integrations. The settings service checks roles and writes the audit log.
export async function setFeatureFlagAction(
  key: string,
  workspaceId: string | null,
  enabled: boolean | null,
): Promise<Out> {
  const user = await requireUserForAction();
  return run(() =>
    integrations.setFlag(
      user,
      String(key),
      workspaceId ? String(workspaceId) : null,
      enabled === null ? null : Boolean(enabled),
    ),
  );
}

export async function setRestrictedIntegrationAction(
  workspaceId: string,
  kind: string,
  allowed: boolean,
): Promise<Out> {
  const user = await requireUserForAction();
  return run(() =>
    integrations.setRestrictedAllowed(user, String(workspaceId), String(kind), Boolean(allowed)),
  );
}

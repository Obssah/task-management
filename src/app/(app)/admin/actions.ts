"use server";

import type { OrgRole, WorkspaceRole, WorkspaceVisibility } from "@prisma/client";
import { revalidatePath } from "next/cache";
import * as admin from "@/server/admin";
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

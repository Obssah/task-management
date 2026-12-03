/**
 * User and workspace administration (SPEC.md §1.2, §1.5, §2.1, §2.4). Every operation checks
 * the rules in src/lib/auth/admin-policy.ts or src/lib/auth/policy.ts, runs in one transaction
 * and writes an audit entry in that same transaction.
 */
import type { OrgRole, Prisma, WorkspaceRole, WorkspaceVisibility } from "@prisma/client";
import {
  canChangeRole,
  canDeactivate,
  canInvite,
  canReactivate,
  canSetManager,
  type Subject,
} from "@/lib/auth/admin-policy";
import { can } from "@/lib/auth/policy";
import { recordEvent } from "./audit";
import { prisma } from "./db";
import { revokeAccess } from "./revoke";
import { createDefaultWorkflow } from "./workflow";
import { createInvitation } from "./invitations";
import { mailer } from "./mailer";
import type { CurrentUser } from "./session";

export type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };
const fail = (error: string): { ok: false; error: string } => ({ ok: false, error });

const subject = (u: { id: string; orgRole: OrgRole; deactivatedAt: Date | null }): Subject => ({
  id: u.id,
  orgRole: u.orgRole,
  active: !u.deactivatedAt,
});

async function loadTarget(actor: CurrentUser, userId: string) {
  return prisma.user.findFirst({ where: { id: userId, orgId: actor.orgId } });
}

const activeSuperAdmins = (orgId: string) =>
  prisma.user.count({ where: { orgId, orgRole: "SUPER_ADMIN", deactivatedAt: null } });

function audit(
  tx: Prisma.TransactionClient,
  actor: CurrentUser,
  action: string,
  entityType: string,
  entityId: string,
  changes?: Prisma.InputJsonValue,
  workspaceId?: string,
) {
  return recordEvent(tx, {
    orgId: actor.orgId,
    actorId: actor.id,
    action,
    entityType,
    entityId,
    changes,
    workspaceId,
    source: "WEB",
  });
}

// ---------------------------------------------------------------- invitations

export async function inviteUser(
  actor: CurrentUser,
  input: { email: string; name: string; orgRole: OrgRole; reportingManagerId: string | null },
  appUrl: string,
): Promise<Result<{ link: string }>> {
  const d = canInvite(actor.orgRole, input.orgRole);
  if (!d.ok) return fail(d.reason);
  if (input.reportingManagerId) {
    const m = await loadTarget(actor, input.reportingManagerId);
    if (!m || m.deactivatedAt || m.orgRole === "GUEST")
      return fail("Choose an active person as manager.");
  }
  const r = await createInvitation({
    ...input,
    orgId: actor.orgId,
    invitedById: actor.id,
    reportingManagerId: input.orgRole === "GUEST" ? null : input.reportingManagerId,
  });
  if ("error" in r) return fail(r.error);
  const link = `${appUrl}/invite/${r.token}`;
  await mailer.send({
    to: input.email.trim().toLowerCase(),
    subject: `${actor.name} invited you to [COMPANY] Tasks`,
    text: `${actor.name} invited you to join. Open this link within 7 days to set your password:\n\n${link}`,
  });
  return { ok: true, link };
}

export async function revokeInvitation(actor: CurrentUser, invitationId: string): Promise<Result> {
  const inv = await prisma.invitation.findFirst({
    where: { id: invitationId, orgId: actor.orgId, status: "PENDING" },
  });
  if (!inv) return fail("That invitation is no longer pending.");
  const d = canInvite(actor.orgRole, inv.orgRole);
  if (!d.ok) return fail(d.reason);
  await prisma.$transaction(async (tx) => {
    await tx.invitation.update({ where: { id: inv.id }, data: { status: "REVOKED" } });
    await audit(tx, actor, "invitation.revoke", "invitation", inv.id, { email: inv.email });
  });
  return { ok: true };
}

// ---------------------------------------------------------------- users

export async function changeRole(actor: CurrentUser, userId: string, to: OrgRole): Promise<Result> {
  const target = await loadTarget(actor, userId);
  if (!target) return fail("That person isn’t in your organisation.");
  const d = canChangeRole(
    subject({ ...actor, deactivatedAt: null }),
    subject(target),
    to,
    await activeSuperAdmins(actor.orgId),
  );
  if (!d.ok) return fail(d.reason);
  await prisma.$transaction(
    async (tx) => {
      // Re-check the Super Admin count inside the transaction (two demotions at once).
      if (target.orgRole === "SUPER_ADMIN") {
        const n = await tx.user.count({
          where: { orgId: actor.orgId, orgRole: "SUPER_ADMIN", deactivatedAt: null },
        });
        if (n <= 1) throw new Error("last super admin");
      }
      await tx.user.update({
        where: { id: target.id },
        data: { orgRole: to, ...(to === "GUEST" ? { reportingManagerId: null } : {}) },
      });
      if (to === "GUEST") {
        // Guests hold no workspace memberships and are nobody's manager (§1.2).
        const lost = await tx.workspaceMembership.findMany({
          where: { userId: target.id },
          select: { workspaceId: true },
        });
        await tx.workspaceMembership.deleteMany({ where: { userId: target.id } });
        for (const m of lost) {
          await revokeAccess(tx, {
            orgId: actor.orgId,
            actorId: actor.id,
            userId: target.id,
            workspaceId: m.workspaceId,
          });
        }
        await tx.user.updateMany({
          where: { reportingManagerId: target.id },
          data: { reportingManagerId: target.reportingManagerId },
        });
      }
      await audit(tx, actor, "user.role_change", "user", target.id, { from: target.orgRole, to });
    },
    { isolationLevel: "Serializable" },
  );
  return { ok: true };
}

/** Ids above `userId` in the reporting line, nearest first (bounded to stop on bad data). */
async function chainAbove(orgId: string, userId: string): Promise<string[]> {
  const chain: string[] = [];
  let current: string | null = userId;
  for (let i = 0; current && i < 50; i++) {
    const u: { reportingManagerId: string | null } | null = await prisma.user.findFirst({
      where: { id: current, orgId },
      select: { reportingManagerId: true },
    });
    current = u?.reportingManagerId ?? null;
    if (current) chain.push(current);
  }
  return chain;
}

export async function setManager(
  actor: CurrentUser,
  userId: string,
  managerId: string | null,
): Promise<Result> {
  const target = await loadTarget(actor, userId);
  if (!target) return fail("That person isn’t in your organisation.");
  const manager = managerId ? await loadTarget(actor, managerId) : null;
  if (managerId && !manager) return fail("Choose a manager from your organisation.");
  const d = canSetManager(
    actor.orgRole,
    subject(target),
    manager ? subject(manager) : null,
    manager ? [manager.id, ...(await chainAbove(actor.orgId, manager.id))] : [],
  );
  if (!d.ok) return fail(d.reason);
  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: target.id },
      data: { reportingManagerId: manager?.id ?? null },
    });
    await audit(tx, actor, "user.manager_change", "user", target.id, {
      from: target.reportingManagerId,
      to: manager?.id ?? null,
    });
  });
  return { ok: true };
}

/** §1.5 deactivation, in one transaction. */
export async function deactivateUser(actor: CurrentUser, userId: string): Promise<Result> {
  const target = await loadTarget(actor, userId);
  if (!target) return fail("That person isn’t in your organisation.");
  const d = canDeactivate(
    subject({ ...actor, deactivatedAt: null }),
    subject(target),
    await activeSuperAdmins(actor.orgId),
  );
  if (!d.ok) return fail(d.reason);
  const now = new Date();
  await prisma.$transaction(
    async (tx) => {
      if (target.orgRole === "SUPER_ADMIN") {
        const n = await tx.user.count({
          where: { orgId: actor.orgId, orgRole: "SUPER_ADMIN", deactivatedAt: null },
        });
        if (n <= 1) throw new Error("last super admin");
      }
      await tx.user.update({ where: { id: target.id }, data: { deactivatedAt: now } });
      // §1.4: revoke sessions, API tokens, the calendar link and push subscriptions.
      const sessions = await tx.session.deleteMany({ where: { userId: target.id } });
      await tx.apiToken.updateMany({
        where: { userId: target.id, revokedAt: null },
        data: { revokedAt: now },
      });
      await tx.calendarFeed.deleteMany({ where: { userId: target.id } });
      await tx.pushSubscription.deleteMany({ where: { userId: target.id } });
      // …and end their live realtime connections now, not when the token expires.
      await recordEvent(tx, {
        orgId: actor.orgId,
        actorId: actor.id,
        action: "auth.sessions_revoked",
        entityType: "user",
        entityId: target.id,
        source: "WEB",
        notify: [target.id],
        notice: { kind: "session_revoked" },
      });
      // Stop any running timer at the deactivation time.
      const timers = await tx.timeEntry.updateMany({
        where: { userId: target.id, endedAt: null },
        data: { endedAt: now },
      });
      await tx.timer.deleteMany({ where: { userId: target.id } });
      // Open tasks they are accountable for need a new owner.
      const flagged = await tx.task.updateMany({
        where: {
          accountableAssigneeId: target.id,
          deletedAt: null,
          status: { category: { notIn: ["DONE", "CANCELLED"] } },
        },
        data: { needsReassignment: true },
      });
      // Their direct reports now report to their manager.
      const repointed = await tx.user.updateMany({
        where: { reportingManagerId: target.id },
        data: { reportingManagerId: target.reportingManagerId },
      });
      await tx.invitation.updateMany({
        where: { invitedById: target.id, status: "PENDING" },
        data: { status: "REVOKED" },
      });
      await audit(tx, actor, "user.deactivate", "user", target.id, {
        sessionsRevoked: sessions.count,
        timersStopped: timers.count,
        tasksFlagged: flagged.count,
        reportsRepointed: repointed.count,
      });
    },
    { isolationLevel: "Serializable" },
  );
  return { ok: true };
}

export async function reactivateUser(actor: CurrentUser, userId: string): Promise<Result> {
  const target = await loadTarget(actor, userId);
  if (!target) return fail("That person isn’t in your organisation.");
  const d = canReactivate(subject({ ...actor, deactivatedAt: null }), subject(target));
  if (!d.ok) return fail(d.reason);
  await prisma.$transaction(async (tx) => {
    await tx.user.update({ where: { id: target.id }, data: { deactivatedAt: null } });
    await audit(tx, actor, "user.reactivate", "user", target.id);
  });
  return { ok: true };
}

// ---------------------------------------------------------------- workspaces

function wsResource(w: { id: string; orgId: string; visibility: WorkspaceVisibility }) {
  return { kind: "workspace" as const, id: w.id, orgId: w.orgId, visibility: w.visibility };
}

export async function createWorkspace(
  actor: CurrentUser,
  name: string,
  visibility: WorkspaceVisibility,
): Promise<Result<{ id: string }>> {
  const clean = name.trim().slice(0, 80);
  if (!clean) return fail("Give the workspace a name.");
  if (actor.orgRole !== "ADMIN" && actor.orgRole !== "SUPER_ADMIN")
    return fail("Only admins can create workspaces.");
  if (visibility === "RESTRICTED" && actor.orgRole !== "SUPER_ADMIN")
    return fail("Only a Super Admin can create restricted workspaces.");
  const ws = await prisma.$transaction(async (tx) => {
    const w = await tx.workspace.create({ data: { orgId: actor.orgId, name: clean, visibility } });
    await createDefaultWorkflow(tx, actor.orgId, w.id);
    // The creator manages it. For restricted workspaces this is the audited self-add (§2.1).
    await tx.workspaceMembership.create({
      data: { orgId: actor.orgId, workspaceId: w.id, userId: actor.id, role: "MANAGER" },
    });
    await audit(
      tx,
      actor,
      "workspace.create",
      "workspace",
      w.id,
      { name: clean, visibility },
      w.id,
    );
    return w;
  });
  return { ok: true, id: ws.id };
}

async function loadWorkspaceForMembership(actor: CurrentUser, workspaceId: string) {
  const ws = await prisma.workspace.findFirst({ where: { id: workspaceId, orgId: actor.orgId } });
  if (!ws) return null;
  // Restricted: only a Super Admin manages membership. Others: workspace managers and admins.
  return can(actor.actor, "workspace.manageMembers", wsResource(ws)) ? ws : null;
}

export async function addMember(
  actor: CurrentUser,
  workspaceId: string,
  userId: string,
  role: WorkspaceRole,
): Promise<Result> {
  const ws = await loadWorkspaceForMembership(actor, workspaceId);
  if (!ws) return fail("You can’t manage members of this workspace.");
  const user = await loadTarget(actor, userId);
  if (!user || user.deactivatedAt) return fail("Choose an active person from your organisation.");
  if (user.orgRole === "GUEST")
    return fail("Guests can’t join workspaces. Share a project with them instead.");
  try {
    await prisma.$transaction(async (tx) => {
      await tx.workspaceMembership.create({
        data: { orgId: actor.orgId, workspaceId: ws.id, userId: user.id, role },
      });
      await audit(
        tx,
        actor,
        "workspace.member_add",
        "workspace",
        ws.id,
        { userId: user.id, role },
        ws.id,
      );
    });
  } catch {
    return fail(`${user.name} is already a member.`);
  }
  return { ok: true };
}

export async function changeMemberRole(
  actor: CurrentUser,
  workspaceId: string,
  userId: string,
  role: WorkspaceRole,
): Promise<Result> {
  const ws = await loadWorkspaceForMembership(actor, workspaceId);
  if (!ws) return fail("You can’t manage members of this workspace.");
  const m = await prisma.workspaceMembership.findUnique({
    where: { workspaceId_userId: { workspaceId: ws.id, userId } },
  });
  if (!m) return fail("That person isn’t a member.");
  if (m.role === "MANAGER" && role !== "MANAGER") {
    const managers = await prisma.workspaceMembership.count({
      where: { workspaceId: ws.id, role: "MANAGER" },
    });
    if (managers <= 1)
      return fail("A workspace needs at least one manager. Make someone else manager first.");
  }
  await prisma.$transaction(async (tx) => {
    await tx.workspaceMembership.update({ where: { id: m.id }, data: { role } });
    await audit(
      tx,
      actor,
      "workspace.member_role",
      "workspace",
      ws.id,
      { userId, from: m.role, to: role },
      ws.id,
    );
  });
  return { ok: true };
}

/** §2.4 removal. Realtime disconnection and inbox/favourites clean-up arrive with phases 3–4. */
export async function removeMember(
  actor: CurrentUser,
  workspaceId: string,
  userId: string,
): Promise<Result> {
  const ws = await loadWorkspaceForMembership(actor, workspaceId);
  if (!ws) return fail("You can’t manage members of this workspace.");
  const m = await prisma.workspaceMembership.findUnique({
    where: { workspaceId_userId: { workspaceId: ws.id, userId } },
  });
  if (!m) return fail("That person isn’t a member.");
  if (m.role === "MANAGER") {
    const managers = await prisma.workspaceMembership.count({
      where: { workspaceId: ws.id, role: "MANAGER" },
    });
    if (managers <= 1)
      return fail("A workspace needs at least one manager. Make someone else manager first.");
  }
  const now = new Date();
  await prisma.$transaction(async (tx) => {
    await tx.workspaceMembership.delete({ where: { id: m.id } });
    const inWs = { project: { workspaceId: ws.id } };
    const unassigned = await tx.taskAssignee.deleteMany({ where: { userId, task: inWs } });
    const flagged = await tx.task.updateMany({
      where: { ...inWs, accountableAssigneeId: userId },
      data: { accountableAssigneeId: null, needsReassignment: true },
    });
    const timers = await tx.timeEntry.updateMany({
      where: { userId, endedAt: null, task: inWs },
      data: { endedAt: now },
    });
    await tx.timer.deleteMany({
      where: {
        userId,
        taskId: {
          in: (await tx.task.findMany({ where: inWs, select: { id: true } })).map((t) => t.id),
        },
      },
    });
    await audit(
      tx,
      actor,
      "workspace.member_remove",
      "workspace",
      ws.id,
      {
        userId,
        unassigned: unassigned.count,
        tasksFlagged: flagged.count,
        timersStopped: timers.count,
      },
      ws.id,
    );
    // §2.4: if they can no longer see the workspace at all (it isn't public to them and
    // they aren't an Admin of a non-restricted one), clean up and tell their open sessions.
    const removed = await tx.user.findUniqueOrThrow({
      where: { id: userId },
      select: { orgRole: true },
    });
    const isAdminRole = removed.orgRole === "ADMIN" || removed.orgRole === "SUPER_ADMIN";
    const stillSees =
      removed.orgRole !== "GUEST" &&
      (ws.visibility === "PUBLIC" || (ws.visibility === "PRIVATE" && isAdminRole));
    if (!stillSees)
      await revokeAccess(tx, { orgId: actor.orgId, actorId: actor.id, userId, workspaceId: ws.id });
  });
  return { ok: true };
}

// ---------------------------------------------------------------- org security (Super Admin)

export async function updateSecuritySettings(
  actor: CurrentUser,
  input: {
    allowedEmailDomains: string[];
    require2faRoles: OrgRole[];
    require2faRestricted: boolean;
  },
): Promise<Result> {
  if (actor.orgRole !== "SUPER_ADMIN")
    return fail("Only a Super Admin can change organisation security settings.");
  const domains = [
    ...new Set(
      input.allowedEmailDomains
        .map((d) => d.trim().toLowerCase().replace(/^@/, ""))
        .filter(Boolean),
    ),
  ];
  if (domains.some((d) => !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(d)))
    return fail("Enter domains like company.com, one per line.");
  const before = await prisma.organization.findUniqueOrThrow({ where: { id: actor.orgId } });
  await prisma.$transaction(async (tx) => {
    await tx.organization.update({
      where: { id: actor.orgId },
      data: {
        allowedEmailDomains: domains,
        require2faRoles: input.require2faRoles,
        require2faRestricted: input.require2faRestricted,
      },
    });
    await audit(tx, actor, "org.security_settings", "organization", actor.orgId, {
      from: {
        domains: before.allowedEmailDomains,
        roles: before.require2faRoles,
        restricted: before.require2faRestricted,
      },
      to: { domains, roles: input.require2faRoles, restricted: input.require2faRestricted },
    });
  });
  return { ok: true };
}

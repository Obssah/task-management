/**
 * Permission filters applied INSIDE database queries (SPEC.md §1.3, §2.2). They must agree
 * with `can()` in src/lib/auth/policy.ts; tests/integration/permission-matrix.test.ts checks
 * every role × visibility × membership combination against both.
 */
import type { Prisma } from "@prisma/client";
import type { Actor } from "@/lib/auth/policy";

const isAdmin = (a: Actor) => a.orgRole === "SUPER_ADMIN" || a.orgRole === "ADMIN";

export function workspaceWhere(actor: Actor): Prisma.WorkspaceWhereInput {
  if (!actor.active || actor.orgRole === "GUEST") return { id: { in: [] } };
  const member = { memberships: { some: { userId: actor.id } } };
  return {
    orgId: actor.orgId,
    archivedAt: null,
    ...(actor.excludedWorkspaceIds?.size ? { id: { notIn: [...actor.excludedWorkspaceIds] } } : {}),
    OR: isAdmin(actor)
      ? [{ visibility: { in: ["PUBLIC", "PRIVATE"] } }, member]
      : [{ visibility: "PUBLIC" }, member],
  };
}

export function projectWhere(actor: Actor): Prisma.ProjectWhereInput {
  if (!actor.active) return { id: { in: [] } };
  if (actor.orgRole === "GUEST") {
    return {
      orgId: actor.orgId,
      archivedAt: null,
      guests: { some: { userId: actor.id } },
      workspace: { visibility: { not: "RESTRICTED" }, archivedAt: null },
    };
  }
  return { archivedAt: null, workspace: workspaceWhere(actor) };
}

export function taskWhere(actor: Actor): Prisma.TaskWhereInput {
  return { deletedAt: null, project: projectWhere(actor) };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Malformed ids are treated exactly like missing ones (404), never as errors. */
export const isUuid = (id: string) => UUID.test(id);

// ---------------------------------------------------------------------------
// Used outside a browser session (worker, realtime gateway, background jobs).

import type { PrismaClient } from "@prisma/client";

type Db = Pick<PrismaClient, "user" | "workspace" | "task" | "project">;

/** Build the policy Actor for a user from the database. Null if missing or deactivated. */
export async function loadActor(db: Db, userId: string): Promise<Actor | null> {
  if (!isUuid(userId)) return null;
  const u = await db.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      orgId: true,
      orgRole: true,
      deactivatedAt: true,
      memberships: { select: { workspaceId: true, role: true } },
      guestProjects: { select: { projectId: true } },
    },
  });
  if (!u || u.deactivatedAt) return null;
  return {
    id: u.id,
    orgId: u.orgId,
    orgRole: u.orgRole,
    active: true,
    memberships: new Map(u.memberships.map((m) => [m.workspaceId, m.role])),
    guestProjects: new Set(u.guestProjects.map((g) => g.projectId)),
  };
}

/** Can this user see anything in the workspace right now? (Workspace or, for guests, a project.) */
export async function canSeeWorkspace(
  db: Db,
  userId: string,
  workspaceId: string,
): Promise<boolean> {
  const actor = await loadActor(db, userId);
  if (!actor || !isUuid(workspaceId)) return false;
  if (actor.orgRole === "GUEST")
    return (await db.project.count({ where: { workspaceId, ...projectWhere(actor) } })) > 0;
  return (await db.workspace.count({ where: { id: workspaceId, ...workspaceWhere(actor) } })) > 0;
}

export async function canSeeTask(db: Db, userId: string, taskId: string): Promise<boolean> {
  const actor = await loadActor(db, userId);
  if (!actor || !isUuid(taskId)) return false;
  return (await db.task.count({ where: { id: taskId, ...taskWhere(actor) } })) > 0;
}

// ---------------------------------------------------------------------------
// §7.2 private manager comments. Must agree with can(..., "task.viewPrivateManagerComments")
// plus "the author sees their own" (still never when the author is an assignee).

/**
 * Comments this actor may see, on tasks they may see. Use on every surface that reads
 * comments: the thread, counts, search, notifications, the inbox and realtime.
 */
export function commentWhere(actor: Actor): Prisma.CommentWhereInput {
  const visibleTask = taskWhere(actor);
  if (!actor.active || actor.orgRole === "GUEST")
    return { deletedAt: null, visibility: "EVERYONE", task: visibleTask };
  const privileged: Prisma.CommentWhereInput[] = [
    { authorId: actor.id },
    {
      task: {
        project: {
          workspace: { memberships: { some: { userId: actor.id, role: "MANAGER" } } },
        },
      },
    },
    { task: { assignees: { some: { user: { reportingManagerId: actor.id } } } } },
  ];
  if (actor.orgRole === "ADMIN" || actor.orgRole === "SUPER_ADMIN") {
    // Admins with access: not in restricted workspaces, where only membership counts.
    privileged.push({ task: { project: { workspace: { visibility: { not: "RESTRICTED" } } } } });
  }
  return {
    deletedAt: null,
    task: visibleTask,
    OR: [
      { visibility: "EVERYONE" },
      {
        visibility: "PRIVATE",
        task: { assignees: { none: { userId: actor.id } } },
        OR: privileged,
      },
    ],
  };
}

export async function canSeeComment(
  db: Db & Pick<PrismaClient, "comment">,
  userId: string,
  commentId: string,
): Promise<boolean> {
  const actor = await loadActor(db, userId);
  if (!actor || !isUuid(commentId)) return false;
  return (await db.comment.count({ where: { id: commentId, ...commentWhere(actor) } })) > 0;
}

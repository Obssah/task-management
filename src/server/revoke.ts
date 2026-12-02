/**
 * Access loss clean-up (SPEC.md §2.4). Runs whenever someone stops being able to see a
 * workspace (removed, became a Guest) or a task (moved into a workspace they are not in).
 * Everything happens in the caller's transaction, so the change and the clean-up are one.
 */
import type { Prisma } from "@prisma/client";
import { recordEvent } from "./audit";

export interface RevokeInput {
  orgId: string;
  actorId: string | null;
  userId: string;
  /** Lost the whole workspace … */
  workspaceId?: string;
  /** … or only these tasks (e.g. a task moved into a restricted workspace). */
  taskIds?: string[];
}

export async function revokeAccess(tx: Prisma.TransactionClient, r: RevokeInput) {
  const taskScope: Prisma.TaskWhereInput = r.workspaceId
    ? { project: { workspaceId: r.workspaceId } }
    : { id: { in: r.taskIds ?? [] } };
  const tasks = await tx.task.findMany({ where: taskScope, select: { id: true } });
  const taskIds = tasks.map((t) => t.id);
  const projectIds = r.workspaceId
    ? (
        await tx.project.findMany({ where: { workspaceId: r.workspaceId }, select: { id: true } })
      ).map((p) => p.id)
    : [];

  // Favourites, recents (and, from phase 4, notification inbox items) about what they lost.
  const favorites = await tx.favorite.deleteMany({
    where: {
      userId: r.userId,
      OR: [
        { kind: "TASK", targetId: { in: taskIds } },
        { kind: "PROJECT", targetId: { in: projectIds } },
      ],
    },
  });
  const recents = await tx.recentTask.deleteMany({
    where: { userId: r.userId, taskId: { in: taskIds } },
  });
  // Their assignments and running timers there.
  await tx.taskAssignee.deleteMany({ where: { userId: r.userId, taskId: { in: taskIds } } });
  await tx.task.updateMany({
    where: { id: { in: taskIds }, accountableAssigneeId: r.userId },
    data: { accountableAssigneeId: null, needsReassignment: true },
  });
  const timers = await tx.timeEntry.updateMany({
    where: { userId: r.userId, endedAt: null, taskId: { in: taskIds } },
    data: { endedAt: new Date() },
  });

  // A content-free notice to the person (the realtime gateway also drops their live
  // subscriptions). It names no workspace or task they can no longer see.
  await recordEvent(tx, {
    orgId: r.orgId,
    workspaceId: r.workspaceId ?? null,
    actorId: r.actorId,
    action: "access.revoked",
    entityType: "user",
    entityId: r.userId,
    changes: {
      workspaceId: r.workspaceId ?? null,
      tasks: taskIds.length,
      favorites: favorites.count,
      recents: recents.count,
      timersStopped: timers.count,
    },
    source: r.actorId ? "WEB" : "SYSTEM",
    notify: [r.userId],
    notice: { kind: "access_revoked", workspaceId: r.workspaceId ?? null, taskIds },
  });
}

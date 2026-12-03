/**
 * Access loss clean-up (SPEC.md §2.4). Runs whenever someone stops being able to see a
 * workspace (removed, became a Guest) or a task (moved into a workspace they are not in).
 * Everything happens in the caller's transaction, so the change and the clean-up are one.
 */
import type { Prisma } from "@prisma/client";
import { recordEvent } from "./audit";
import { notify } from "./notifications/enqueue";
import { stopTimersOnTasks } from "./time/stop";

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
  const orphaned = await tx.task.findMany({
    where: { id: { in: taskIds }, accountableAssigneeId: r.userId },
    select: {
      id: true,
      number: true,
      title: true,
      project: { select: { key: true, workspaceId: true } },
    },
  });
  await tx.task.updateMany({
    where: { id: { in: orphaned.map((t) => t.id) } },
    data: { accountableAssigneeId: null, needsReassignment: true },
  });
  // Follow-ups addressed to them there end; approvals they asked for there lapse.
  await tx.followUpRequest.updateMany({
    where: {
      assigneeId: r.userId,
      followUp: { taskId: { in: taskIds } },
      state: { in: ["SCHEDULED", "SENT", "MISSED"] },
    },
    data: { state: "CANCELLED" },
  });
  await tx.followUp.updateMany({
    where: { assigneeId: r.userId, taskId: { in: taskIds }, cancelledAt: null },
    data: { cancelledAt: new Date(), nextAt: null },
  });
  await tx.approval.updateMany({
    where: { requesterId: r.userId, taskId: { in: taskIds }, state: "PENDING" },
    data: { state: "CANCELLED", decidedAt: new Date() },
  });
  // Unread inbox items about what they lost are hidden by the inbox's own re-check; mark
  // them read so badges and digests don't count them.
  await tx.notification.updateMany({
    where: { userId: r.userId, taskId: { in: taskIds }, readAt: null },
    data: { readAt: new Date() },
  });
  // §8.1 "reassignment needed": tell the workspace's managers.
  for (const t of orphaned) {
    const managers = await tx.workspaceMembership.findMany({
      where: { workspaceId: t.project.workspaceId, role: "MANAGER" },
      select: { userId: true },
    });
    await notify(tx, {
      orgId: r.orgId,
      kind: "reassignment_needed",
      actorId: r.actorId,
      recipients: managers.map((m) => m.userId).filter((id) => id !== r.userId),
      workspaceId: t.project.workspaceId,
      taskId: t.id,
      title: `${t.project.key}-${t.number} needs a new accountable assignee`,
      body: t.title,
      url: `/tasks/${t.id}`,
    });
  }
  const timersStopped = await stopTimersOnTasks(tx, taskIds, new Date(), { userId: r.userId });
  // Paused timers there go too: they can't be resumed without access.
  await tx.timer.deleteMany({ where: { userId: r.userId, taskId: { in: taskIds } } });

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
      timersStopped,
    },
    source: r.actorId ? "WEB" : "SYSTEM",
    notify: [r.userId],
    notice: { kind: "access_revoked", workspaceId: r.workspaceId ?? null, taskIds },
  });
  // §8.1 "removal from a workspace": in the inbox and by email, naming nothing.
  if (r.workspaceId)
    await notify(tx, {
      orgId: r.orgId,
      kind: "access_removed",
      actorId: r.actorId,
      recipients: [r.userId],
      title: "Your access to a workspace changed",
      body: "Ask your manager if you think this is a mistake.",
      url: "/my-tasks",
      noRecheck: true,
    });
}

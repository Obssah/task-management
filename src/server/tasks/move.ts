/**
 * Moving a task to another project, possibly in another workspace (SPEC.md §3.5).
 *
 * A move is always previewed first; the same plan is then executed. The task's subtasks move
 * with it (§3.2: subtasks live in their parent's project).
 */
import type { Prisma } from "@prisma/client";
import { can, type TaskResource } from "@/lib/auth/policy";
import { canSeeWorkspace, isUuid, projectWhere, taskWhere } from "../access";
import { recordEvent } from "../audit";
import { prisma } from "../db";
import { revokeAccess } from "../revoke";
import type { CurrentUser } from "../session";

export interface MovePlan {
  taskKey: string;
  targetProject: { id: string; name: string; workspaceName: string };
  tasksMoving: number;
  statusChanges: { from: string; to: string }[];
  droppedFields: string[];
  removedAssignees: { id: string; name: string }[];
  droppedLinks: string[];
  intoRestricted: boolean;
  outOfRestricted: boolean;
}

export type MoveResult =
  { ok: true; plan: MovePlan; moved: boolean; newKey?: string } | { ok: false; error: string };

const fail = (error: string): { ok: false; error: string } => ({ ok: false, error });

async function subtree(rootId: string): Promise<string[]> {
  const ids = [rootId];
  for (let i = 0; i < ids.length && ids.length < 2000; i++) {
    const kids = await prisma.task.findMany({
      where: { parentId: ids[i]!, deletedAt: null },
      select: { id: true },
    });
    ids.push(...kids.map((k) => k.id));
  }
  return ids;
}

export async function moveTaskToProject(
  user: CurrentUser,
  taskId: string,
  targetProjectId: string,
  confirm: boolean,
): Promise<MoveResult> {
  if (!isUuid(taskId) || !isUuid(targetProjectId)) return fail("This task doesn’t exist.");
  const task = await prisma.task.findFirst({
    where: { id: taskId, ...taskWhere(user.actor) },
    include: { project: { include: { workspace: true } }, assignees: true },
  });
  if (!task) return fail("This task doesn’t exist.");
  const srcWs = task.project.workspace;
  const res: TaskResource = {
    kind: "task",
    orgId: task.orgId,
    projectId: task.projectId,
    assigneeIds: task.assignees.map((a) => a.userId),
    workspace: { kind: "workspace", id: srcWs.id, orgId: task.orgId, visibility: srcWs.visibility },
  };
  if (!can(user.actor, "task.edit", res)) return fail("You can view this task but not move it.");
  if (task.parentId) return fail("Subtasks move with their parent. Move the parent task instead.");

  const target = await prisma.project.findFirst({
    where: { id: targetProjectId, archivedAt: null, ...projectWhere(user.actor) },
    include: { workspace: true },
  });
  if (!target) return fail("Choose a project you can see.");
  if (target.id === task.projectId) return fail("The task is already in this project.");
  const tgtWs = target.workspace;
  if (
    !can(user.actor, "task.create", {
      kind: "task",
      orgId: target.orgId,
      projectId: target.id,
      assigneeIds: [],
      workspace: {
        kind: "workspace",
        id: tgtWs.id,
        orgId: target.orgId,
        visibility: tgtWs.visibility,
      },
    })
  ) {
    return fail("You can’t add tasks to that project.");
  }
  const crossWs = tgtWs.id !== srcWs.id;
  const outOfRestricted = crossWs && srcWs.visibility === "RESTRICTED";
  const intoRestricted = crossWs && tgtWs.visibility === "RESTRICTED";
  // §3.5: work leaves a restricted workspace only with a Super Admin's confirmation.
  if (outOfRestricted && user.orgRole !== "SUPER_ADMIN")
    return fail("Moving work out of a restricted workspace needs a Super Admin.");

  const ids = await subtree(task.id);
  const tasks = await prisma.task.findMany({
    where: { id: { in: ids } },
    include: {
      status: true,
      assignees: { include: { user: { select: { id: true, name: true } } } },
      fieldValues: { include: { field: true } },
      labels: { include: { label: true } },
      blocking: {
        include: {
          blocked: {
            select: {
              id: true,
              project: {
                select: {
                  key: true,
                  workspaceId: true,
                  workspace: { select: { visibility: true } },
                },
              },
              number: true,
            },
          },
        },
      },
      blockedBy: {
        include: {
          blocking: {
            select: {
              id: true,
              project: {
                select: {
                  key: true,
                  workspaceId: true,
                  workspace: { select: { visibility: true } },
                },
              },
              number: true,
            },
          },
        },
      },
      relatedFrom: {
        include: {
          taskB: {
            select: {
              id: true,
              project: {
                select: {
                  key: true,
                  workspaceId: true,
                  workspace: { select: { visibility: true } },
                },
              },
              number: true,
            },
          },
        },
      },
      relatedTo: {
        include: {
          taskA: {
            select: {
              id: true,
              project: {
                select: {
                  key: true,
                  workspaceId: true,
                  workspace: { select: { visibility: true } },
                },
              },
              number: true,
            },
          },
        },
      },
    },
  });

  // Statuses: same name, else the first status of the same category (§3.5, §4.1).
  const tgtStatuses = await prisma.status.findMany({
    where: { workspaceId: tgtWs.id },
    orderBy: { position: "asc" },
  });
  const statusFor = (s: { name: string; category: string }) =>
    tgtStatuses.find((t) => t.name === s.name) ??
    tgtStatuses.find((t) => t.category === s.category)!;
  const srcStatuses = await prisma.status.findMany({ where: { workspaceId: srcWs.id } });

  // Custom fields: kept where a field of the same name and type exists.
  const tgtFields = await prisma.customField.findMany({
    where: { workspaceId: tgtWs.id, archivedAt: null },
  });
  const fieldFor = (f: { name: string; type: string }) =>
    tgtFields.find((t) => t.name === f.name && t.type === f.type);

  // People who must be members of the destination.
  const tgtMembers = new Set(
    (
      await prisma.workspaceMembership.findMany({
        where: { workspaceId: tgtWs.id },
        select: { userId: true },
      })
    ).map((m) => m.userId),
  );

  // Links that would cross into or out of a restricted workspace after the move (§2.2).
  const moving = new Set(ids);
  type Other = {
    id: string;
    number: number;
    project: { key: string; workspaceId: string; workspace: { visibility: string } };
  };
  const crosses = (o: Other) =>
    !moving.has(o.id) &&
    o.project.workspaceId !== tgtWs.id &&
    (tgtWs.visibility === "RESTRICTED" || o.project.workspace.visibility === "RESTRICTED");

  const plan: MovePlan = {
    taskKey: `${task.project.key}-${task.number}`,
    targetProject: { id: target.id, name: target.name, workspaceName: tgtWs.name },
    tasksMoving: ids.length,
    statusChanges: [],
    droppedFields: [],
    removedAssignees: [],
    droppedLinks: [],
    intoRestricted,
    outOfRestricted,
  };
  const seenStatus = new Set<string>();
  const seenPeople = new Set<string>();
  for (const t of tasks) {
    const to = statusFor(t.status);
    if (to.name !== t.status.name && !seenStatus.has(t.status.name)) {
      plan.statusChanges.push({ from: t.status.name, to: to.name });
      seenStatus.add(t.status.name);
    }
    for (const v of t.fieldValues)
      if (!fieldFor(v.field) && !plan.droppedFields.includes(v.field.name))
        plan.droppedFields.push(v.field.name);
    for (const a of t.assignees)
      if (!tgtMembers.has(a.userId) && !seenPeople.has(a.userId)) {
        plan.removedAssignees.push({ id: a.user.id, name: a.user.name });
        seenPeople.add(a.userId);
      }
    for (const d of t.blocking)
      if (crosses(d.blocked))
        plan.droppedLinks.push(`${d.blocked.project.key}-${d.blocked.number}`);
    for (const d of t.blockedBy)
      if (crosses(d.blocking))
        plan.droppedLinks.push(`${d.blocking.project.key}-${d.blocking.number}`);
    for (const r of t.relatedFrom)
      if (crosses(r.taskB)) plan.droppedLinks.push(`${r.taskB.project.key}-${r.taskB.number}`);
    for (const r of t.relatedTo)
      if (crosses(r.taskA)) plan.droppedLinks.push(`${r.taskA.project.key}-${r.taskA.number}`);
  }
  if (!confirm) return { ok: true, plan, moved: false };

  // Who loses sight of these tasks: anyone holding them as favourite or recent who can't see
  // the destination, plus removed assignees.
  const holders = new Set<string>([
    ...(
      await prisma.favorite.findMany({
        where: { kind: "TASK", targetId: { in: ids } },
        select: { userId: true },
      })
    ).map((f) => f.userId),
    ...(
      await prisma.recentTask.findMany({ where: { taskId: { in: ids } }, select: { userId: true } })
    ).map((r) => r.userId),
    ...plan.removedAssignees.map((a) => a.id),
  ]);
  const losing: string[] = [];
  for (const userId of holders)
    if (!(await canSeeWorkspace(prisma, userId, tgtWs.id))) losing.push(userId);

  let rootKey = "";
  await prisma.$transaction(async (tx) => {
    for (const t of tasks) {
      const n = (
        await tx.$queryRaw<
          Array<{ n: number }>
        >`UPDATE projects SET next_number = next_number + 1 WHERE id = ${target.id}::uuid RETURNING next_number - 1 AS n`
      )[0]!.n;
      if (t.id === task.id) rootKey = `${target.key}-${n}`;
      const prev = t.previousStatusId ? srcStatuses.find((s) => s.id === t.previousStatusId) : null;
      const keepAccountable = t.accountableAssigneeId && tgtMembers.has(t.accountableAssigneeId);
      const data: Prisma.TaskUncheckedUpdateInput = {
        projectId: target.id,
        number: n,
        statusId: statusFor(t.status).id,
        previousStatusId: prev ? statusFor(prev).id : null,
        accountableAssigneeId: keepAccountable ? t.accountableAssigneeId : null,
        needsReassignment: t.accountableAssigneeId && !keepAccountable ? true : t.needsReassignment,
        version: { increment: 1 },
      };
      await tx.task.update({ where: { id: t.id }, data });
      await tx.taskAssignee.deleteMany({
        where: { taskId: t.id, userId: { notIn: [...tgtMembers] } },
      });
      for (const v of t.fieldValues) {
        const nf = fieldFor(v.field);
        await tx.taskFieldValue.delete({
          where: { taskId_fieldId: { taskId: t.id, fieldId: v.fieldId } },
        });
        if (nf)
          await tx.taskFieldValue.create({
            data: {
              orgId: t.orgId,
              taskId: t.id,
              fieldId: nf.id,
              value: v.value as Prisma.InputJsonValue,
            },
          });
      }
      if (crossWs) {
        await tx.taskLabel.deleteMany({ where: { taskId: t.id } });
        for (const l of t.labels) {
          const label = await tx.label.upsert({
            where: { workspaceId_name: { workspaceId: tgtWs.id, name: l.label.name } },
            create: { orgId: t.orgId, workspaceId: tgtWs.id, name: l.label.name },
            update: {},
          });
          await tx.taskLabel.create({ data: { orgId: t.orgId, taskId: t.id, labelId: label.id } });
        }
      }
      for (const d of t.blocking)
        if (crosses(d.blocked)) await tx.taskDependency.delete({ where: { id: d.id } });
      for (const d of t.blockedBy)
        if (crosses(d.blocking)) await tx.taskDependency.delete({ where: { id: d.id } });
      for (const r of t.relatedFrom)
        if (crosses(r.taskB))
          await tx.taskRelation.delete({
            where: { taskAId_taskBId: { taskAId: r.taskAId, taskBId: r.taskBId } },
          });
      for (const r of t.relatedTo)
        if (crosses(r.taskA))
          await tx.taskRelation.delete({
            where: { taskAId_taskBId: { taskAId: r.taskAId, taskBId: r.taskBId } },
          });
    }
    // Running timers on moved work stop (§3.5).
    await tx.timeEntry.updateMany({
      where: { taskId: { in: ids }, endedAt: null },
      data: { endedAt: new Date() },
    });
    for (const userId of losing)
      await revokeAccess(tx, { orgId: task.orgId, actorId: user.id, userId, taskIds: ids });
    // Audited in both workspaces' logs: the source sees it left, the destination sees it arrive.
    const changes = {
      from: { project: task.projectId, key: plan.taskKey },
      to: { project: target.id, key: rootKey },
      tasks: ids.length,
      removedAssignees: plan.removedAssignees.map((a) => a.id),
      droppedFields: plan.droppedFields,
      droppedLinks: plan.droppedLinks,
    };
    await recordEvent(tx, {
      orgId: task.orgId,
      workspaceId: srcWs.id,
      actorId: user.id,
      action: "task.move_out",
      entityType: "task",
      entityId: task.id,
      changes,
      source: "WEB",
    });
    if (crossWs)
      await recordEvent(tx, {
        orgId: task.orgId,
        workspaceId: tgtWs.id,
        actorId: user.id,
        action: "task.move_in",
        entityType: "task",
        entityId: task.id,
        changes,
        source: "WEB",
      });
  });
  return { ok: true, plan, moved: true, newKey: rootKey };
}

/**
 * Task writes (SPEC.md §3, §4). Every write:
 *   - loads the task through the viewer's access filter and checks can(task.edit),
 *   - applies optimistic concurrency on `version` (stale writes are refused with the current state),
 *   - records each changed field (old → new) in the audit log in the same transaction.
 */
import { randomUUID } from "node:crypto";
import { Prisma, type Priority, type StatusCategory } from "@prisma/client";
import { can, type TaskResource } from "@/lib/auth/policy";
import { validateFieldValue, type FieldOption, type FieldType } from "@/lib/domain/custom-fields";
import { dueInstant } from "@/lib/domain/due";
import { createsCycle, depthOf } from "@/lib/domain/graph";
import { nextOccurrence, parseRule } from "@/lib/domain/recurrence";
import { sanitizeDoc } from "@/lib/domain/rich-text";
import { localDate } from "@/lib/domain/timer";
import { stopTimersOnTasks } from "../time/stop";
import { trackingForTask } from "../time/tracking";
import { checkTransition } from "@/lib/domain/workflow";
import { isUuid, taskWhere } from "../access";
import { cancelApprovals, requestApproval } from "../approvals";
import { recordEvent } from "../audit";
import { prisma } from "../db";
import { cancelFollowUpsForTask, moveFollowUps } from "../follow-ups";
import { notify } from "../notifications/enqueue";
import type { CurrentUser } from "../session";

export type TaskResult<T = object> =
  | ({ ok: true; version: number } & T)
  | {
      ok: false;
      error: string;
      code?: "NOT_FOUND" | "FORBIDDEN" | "CONFLICT" | "INVALID" | "RULE";
      current?: Record<string, unknown>;
    };

class Refusal extends Error {
  constructor(
    public readonly error: string,
    public readonly code: "NOT_FOUND" | "FORBIDDEN" | "CONFLICT" | "INVALID" | "RULE" = "RULE",
    public readonly current?: Record<string, unknown>,
  ) {
    super(error);
  }
}
const refuse = (
  error: string,
  code?: Refusal["code"],
  current?: Record<string, unknown>,
): never => {
  throw new Refusal(error, code, current);
};

async function run<T extends object>(
  fn: () => Promise<{ version: number } & T>,
): Promise<TaskResult<T>> {
  try {
    return { ok: true, ...(await fn()) };
  } catch (e) {
    if (e instanceof Refusal)
      return { ok: false, error: e.error, code: e.code, current: e.current };
    throw e;
  }
}

const OPEN: StatusCategory[] = ["NOT_STARTED", "ACTIVE", "REVIEW", "PAUSED"];

const taskForWrite = {
  status: true,
  project: { include: { workspace: true } },
  assignees: { select: { userId: true } },
} satisfies Prisma.TaskInclude;
type TaskForWrite = Prisma.TaskGetPayload<{ include: typeof taskForWrite }>;

function resourceOf(t: TaskForWrite): TaskResource {
  const w = t.project.workspace;
  return {
    kind: "task",
    orgId: t.orgId,
    projectId: t.projectId,
    assigneeIds: t.assignees.map((a) => a.userId),
    workspace: { kind: "workspace", id: w.id, orgId: w.orgId, visibility: w.visibility },
  };
}

/** Load a live (not trashed) task the user may edit, or refuse. Invisible = not found. */
async function loadEditable(
  user: CurrentUser,
  taskId: string,
  opts: { includeDeleted?: boolean } = {},
): Promise<TaskForWrite> {
  if (!isUuid(taskId)) refuse("This task doesn’t exist.", "NOT_FOUND");
  const where = taskWhere(user.actor);
  const t = await prisma.task.findFirst({
    where: {
      id: taskId,
      ...where,
      ...(opts.includeDeleted ? { deletedAt: undefined, purgedAt: null } : {}),
    },
    include: taskForWrite,
  });
  if (!t) return refuse("This task doesn’t exist.", "NOT_FOUND");
  if (!can(user.actor, "task.edit", resourceOf(t)))
    refuse("You can view this task but not change it.", "FORBIDDEN");
  return t;
}

const isManagerOf = (user: CurrentUser, workspaceId: string) =>
  user.actor.memberships.get(workspaceId) === "MANAGER" ||
  user.orgRole === "ADMIN" ||
  user.orgRole === "SUPER_ADMIN";

/** Bump the version only if it still matches; otherwise refuse with the current values. */
async function commit(
  tx: Prisma.TransactionClient,
  user: CurrentUser,
  task: TaskForWrite,
  expectedVersion: number,
  data: Prisma.TaskUncheckedUpdateManyInput,
  action: string,
  changes: Record<string, unknown>,
): Promise<number> {
  const updated = await tx.task.updateMany({
    where: { id: task.id, version: expectedVersion },
    data: { ...data, version: { increment: 1 } },
  });
  if (updated.count !== 1) {
    const current = await tx.task.findUnique({ where: { id: task.id }, include: { status: true } });
    refuse("Someone else changed this task while you were editing.", "CONFLICT", {
      version: current?.version,
      title: current?.title,
      status: current?.status.name,
      priority: current?.priority,
      dueAt: current?.dueAt?.toISOString() ?? null,
    });
  }
  await recordEvent(tx, {
    orgId: task.orgId,
    workspaceId: task.project.workspaceId,
    actorId: user.id,
    action,
    entityType: "task",
    entityId: task.id,
    changes: changes as Prisma.InputJsonValue,
    source: "WEB",
  });
  return expectedVersion + 1;
}

async function workspaceMemberIds(workspaceId: string): Promise<Set<string>> {
  const rows = await prisma.workspaceMembership.findMany({
    where: { workspaceId, user: { deactivatedAt: null } },
    select: { userId: true },
  });
  return new Set(rows.map((r) => r.userId));
}

/** Atomic per-project task number. */
async function nextNumber(tx: Prisma.TransactionClient, projectId: string): Promise<number> {
  const rows = await tx.$queryRaw<
    Array<{ n: number }>
  >`UPDATE projects SET next_number = next_number + 1 WHERE id = ${projectId}::uuid RETURNING next_number - 1 AS n`;
  return rows[0]!.n;
}

// ------------------------------------------------------------------ create

export interface CreateTaskInput {
  projectId: string;
  title: string;
  parentId?: string | null;
  statusId?: string | null;
  priority?: Priority;
  assigneeIds?: string[];
  due?: string | null;
  estimateMin?: number | null;
  description?: unknown;
}

export async function createTask(
  user: CurrentUser,
  input: CreateTaskInput,
): Promise<TaskResult<{ id: string; key: string }>> {
  return run(async () => {
    const title = input.title.trim().slice(0, 500);
    if (!title) refuse("Give the task a title.", "INVALID");
    if (!isUuid(input.projectId)) refuse("This project doesn’t exist.", "NOT_FOUND");
    const project = await prisma.project.findFirst({
      where: { id: input.projectId, archivedAt: null, workspace: { orgId: user.orgId } },
      include: { workspace: true },
    });
    if (!project) return refuse("This project doesn’t exist.", "NOT_FOUND");
    const res: TaskResource = {
      kind: "task",
      orgId: project.orgId,
      projectId: project.id,
      assigneeIds: [],
      workspace: {
        kind: "workspace",
        id: project.workspaceId,
        orgId: project.orgId,
        visibility: project.workspace.visibility,
      },
    };
    if (!can(user.actor, "task.view", res)) refuse("This project doesn’t exist.", "NOT_FOUND");
    if (!can(user.actor, "task.create", res))
      refuse("You can view this project but not add tasks to it.", "FORBIDDEN");

    if (input.parentId) {
      const parent = await prisma.task.findFirst({
        where: { id: input.parentId, projectId: project.id, deletedAt: null },
      });
      if (!parent) refuse("Subtasks live in their parent’s project.", "INVALID");
      const depth = await depthOf(
        input.parentId,
        async (id) =>
          (await prisma.task.findUnique({ where: { id }, select: { parentId: true } }))?.parentId ??
          null,
      );
      if (depth + 1 > project.workspace.maxSubtaskDepth) {
        refuse(
          `Subtasks can be nested ${project.workspace.maxSubtaskDepth} levels deep at most in this workspace.`,
          "RULE",
        );
      }
    }
    const statuses = await prisma.status.findMany({
      where: { workspaceId: project.workspaceId },
      orderBy: { position: "asc" },
    });
    const status = input.statusId
      ? statuses.find((s) => s.id === input.statusId)
      : (statuses.find((s) => s.name === "To do") ??
        statuses.find((s) => s.category === "NOT_STARTED"));
    if (!status) return refuse("Choose a valid status.", "INVALID");
    if (status.category !== "NOT_STARTED" && status.category !== "ACTIVE")
      refuse("New tasks start in a not-started or active status.", "INVALID");

    const members = await workspaceMemberIds(project.workspaceId);
    const assignees = [...new Set(input.assigneeIds ?? [])];
    if (assignees.some((a) => !members.has(a)))
      refuse("Assignees must be members of this workspace.", "INVALID");
    const desc = sanitizeDoc(input.description ?? null);
    if (!desc.ok) return refuse(desc.error, "INVALID");
    if (
      input.estimateMin != null &&
      (!Number.isInteger(input.estimateMin) || input.estimateMin < 1 || input.estimateMin > 100_000)
    ) {
      refuse("Enter an estimate between 1 minute and about 1,600 hours.", "INVALID");
    }

    return prisma.$transaction(async (tx) => {
      const next_number = await nextNumber(tx, project.id);
      const task = await tx.task.create({
        data: {
          orgId: project.orgId,
          projectId: project.id,
          parentId: input.parentId ?? null,
          number: next_number,
          title,
          description: desc.doc ? (desc.doc as unknown as Prisma.InputJsonValue) : undefined,
          descriptionText: desc.text,
          statusId: status.id,
          priority: input.priority ?? "MEDIUM",
          reporterId: user.id,
          accountableAssigneeId: assignees[0] ?? null,
          dueAt: input.due ? dueInstant(input.due, project.workspace.timezone) : null,
          estimateBaselineMin: input.estimateMin ?? null,
          estimateCurrentMin: input.estimateMin ?? null,
          firstActiveAt: status.category === "ACTIVE" ? new Date() : null,
          assignees: { create: assignees.map((userId) => ({ orgId: project.orgId, userId })) },
        },
      });
      if (desc.text.trim())
        await tx.descriptionRevision.create({
          data: {
            orgId: project.orgId,
            taskId: task.id,
            authorId: user.id,
            doc: desc.doc as unknown as Prisma.InputJsonValue,
            text: desc.text,
            // Marks it as the version the task was created with (never merged into).
            createdAt: task.createdAt,
          },
        });
      await recordEvent(tx, {
        orgId: project.orgId,
        workspaceId: project.workspaceId,
        actorId: user.id,
        action: "task.create",
        entityType: "task",
        entityId: task.id,
        changes: { title, status: status.name, parentId: input.parentId ?? null, assignees },
        source: "WEB",
        notify: assignees.filter((a) => a !== user.id),
      });
      await notify(tx, {
        orgId: project.orgId,
        kind: "assignment",
        actorId: user.id,
        recipients: assignees,
        workspaceId: project.workspaceId,
        taskId: task.id,
        title: `${user.name} assigned you ${project.key}-${next_number}`,
        body: title,
        url: `/tasks/${task.id}`,
      });
      return { version: task.version, id: task.id, key: `${project.key}-${next_number}` };
    });
  });
}

// ------------------------------------------------------------------ fields

export interface FieldPatch {
  title?: string;
  description?: unknown;
  priority?: Priority;
  /** YYYY-MM-DD or null */
  due?: string | null;
  /** HH:mm or null (date-only = end of that day in the workspace timezone, §3.1) */
  dueTime?: string | null;
  startDate?: string | null;
  estimateMin?: number | null;
  progressManual?: number | null;
  isRequired?: boolean;
  overrunReason?: string | null;
  /** §5.2: a Workspace Manager can lock the estimate. */
  estimateLocked?: boolean;
}

const PRIORITIES: Priority[] = ["URGENT", "HIGH", "MEDIUM", "LOW"];
const isDate = (s: unknown) =>
  typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));

export async function updateTask(
  user: CurrentUser,
  taskId: string,
  expectedVersion: number,
  patch: FieldPatch,
): Promise<TaskResult<{ approvalRequested?: boolean }>> {
  return run(async () => {
    const t = await loadEditable(user, taskId);
    let estimateRequest: number | null | undefined;
    const tz = t.project.workspace.timezone;
    const data: Prisma.TaskUncheckedUpdateManyInput = {};
    const changes: Record<string, { from: unknown; to: unknown }> = {};
    const set = <K extends keyof Prisma.TaskUncheckedUpdateManyInput>(
      field: K,
      from: unknown,
      to: Prisma.TaskUncheckedUpdateManyInput[K],
      shown: unknown = to,
    ) => {
      if (JSON.stringify(from) === JSON.stringify(shown)) return;
      data[field] = to;
      changes[field as string] = { from, to: shown };
    };

    if (patch.title !== undefined) {
      const title = patch.title.trim().slice(0, 500);
      if (!title) refuse("A task needs a title.", "INVALID");
      set("title", t.title, title);
    }
    if (patch.description !== undefined) {
      const d = sanitizeDoc(patch.description);
      if (!d.ok) return refuse(d.error, "INVALID");
      if (d.text !== t.descriptionText || JSON.stringify(d.doc) !== JSON.stringify(t.description)) {
        data.description = d.doc ? (d.doc as unknown as Prisma.InputJsonValue) : Prisma.DbNull;
        data.descriptionText = d.text;
        changes.description = { from: t.descriptionText.slice(0, 200), to: d.text.slice(0, 200) };
      }
    }
    if (patch.priority !== undefined) {
      if (!PRIORITIES.includes(patch.priority)) refuse("Choose a priority.", "INVALID");
      set("priority", t.priority, patch.priority);
    }
    if (patch.due !== undefined || patch.dueTime !== undefined) {
      const date = patch.due !== undefined ? patch.due : t.dueAt ? localDate(t.dueAt, tz) : null;
      const time = patch.dueTime !== undefined ? patch.dueTime : null;
      if (date !== null && !isDate(date)) refuse("Enter a due date.", "INVALID");
      if (time !== null && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time))
        refuse("Enter a time like 14:30.", "INVALID");
      const due = date ? dueInstant(date, tz, time ?? undefined) : null;
      set("dueAt", t.dueAt?.toISOString() ?? null, due, due?.toISOString() ?? null);
      data.dueHasTime = !!(date && time);
    }
    if (patch.startDate !== undefined) {
      if (patch.startDate !== null && !isDate(patch.startDate))
        refuse("Enter a start date.", "INVALID");
      const start = patch.startDate ? new Date(`${patch.startDate}T00:00:00Z`) : null;
      set("startDate", t.startDate?.toISOString().slice(0, 10) ?? null, start, patch.startDate);
    }
    if (patch.estimateMin !== undefined) {
      const est = patch.estimateMin;
      if (est !== null && (!Number.isInteger(est) || est < 1 || est > 100_000))
        refuse("Enter an estimate between 1 minute and about 1,600 hours.", "INVALID");
      const manager = isManagerOf(user, t.project.workspaceId);
      if (t.estimateLocked && !manager && est !== t.estimateCurrentMin)
        refuse("A manager has locked this estimate.", "FORBIDDEN");
      let needsApproval = false;
      if (t.estimateBaselineMin !== null && est !== t.estimateCurrentMin && !manager) {
        // §5.2 / §7.4: once time is logged, an assignee's change is a request for approval.
        needsApproval =
          (await prisma.timeEntry.count({
            where: { taskId: t.id, deletedAt: null, state: { not: "REJECTED" } },
          })) > 0;
      }
      if (needsApproval) {
        estimateRequest = est;
      } else {
        set("estimateCurrentMin", t.estimateCurrentMin, est);
        if (t.estimateBaselineMin === null && est !== null) data.estimateBaselineMin = est; // first accepted value = baseline
        if (est !== t.estimateCurrentMin) data.estimateVersion = { increment: 1 };
      }
    }
    if (patch.estimateLocked !== undefined) {
      if (!isManagerOf(user, t.project.workspaceId))
        refuse("Only workspace managers can lock an estimate.", "FORBIDDEN");
      set("estimateLocked", t.estimateLocked, !!patch.estimateLocked);
    }
    if (patch.progressManual !== undefined) {
      const p = patch.progressManual;
      if (p !== null && (!Number.isInteger(p) || p < 0 || p > 100))
        refuse("Progress is a whole number from 0 to 100.", "INVALID");
      set("progressManual", t.progressManual, p);
    }
    if (patch.isRequired !== undefined) set("isRequired", t.isRequired, !!patch.isRequired);
    if (patch.overrunReason !== undefined) {
      const r = patch.overrunReason?.trim().slice(0, 2000) || null;
      set("overrunReason", t.overrunReason, r);
    }
    const askEstimate = async (tx: Prisma.TransactionClient) => {
      if (estimateRequest === undefined) return;
      await requestApproval(tx, {
        orgId: t.orgId,
        workspaceId: t.project.workspaceId,
        taskId: t.id,
        requesterId: user.id,
        kind: "ESTIMATE_CHANGE",
        exclude: [user.id],
        payload: { from: t.estimateCurrentMin, to: estimateRequest },
        title: `${user.name} wants to change the estimate of ${t.project.key}-${t.number}`,
        taskKey: `${t.project.key}-${t.number}`,
      });
    };
    if (Object.keys(changes).length === 0) {
      if (estimateRequest !== undefined) {
        await prisma.$transaction(askEstimate);
        return { version: t.version, approvalRequested: true };
      }
      return { version: t.version };
    }
    const version = await prisma.$transaction(async (tx) => {
      const v = await commit(tx, user, t, expectedVersion, data, "task.update", changes);
      if ("description" in changes)
        await saveDescriptionRevision(tx, {
          orgId: t.orgId,
          taskId: t.id,
          authorId: user.id,
          previous: { doc: t.description, text: t.descriptionText, at: t.updatedAt },
          taskCreatedAt: t.createdAt,
          doc: data.description === Prisma.DbNull ? null : data.description,
          text: String(data.descriptionText ?? ""),
        });
      await askEstimate(tx);
      if ("estimateCurrentMin" in changes)
        await recordEstimateChange(
          tx,
          t,
          t.estimateCurrentMin,
          data.estimateCurrentMin as number | null,
          user.id,
          null,
        );
      return v;
    });
    return { version, ...(estimateRequest !== undefined ? { approvalRequested: true } : {}) };
  });
}

export async function setAssignees(
  user: CurrentUser,
  taskId: string,
  expectedVersion: number,
  assigneeIds: string[],
  accountableId: string | null,
): Promise<TaskResult> {
  return run(async () => {
    const t = await loadEditable(user, taskId);
    const ids = [...new Set(assigneeIds)];
    const members = await workspaceMemberIds(t.project.workspaceId);
    if (ids.some((id) => !members.has(id)))
      refuse("Assignees must be members of this workspace.", "INVALID");
    const accountable =
      ids.length === 0
        ? null
        : accountableId && ids.includes(accountableId)
          ? accountableId
          : ids[0]!;
    const before = t.assignees.map((a) => a.userId).sort();
    const version = await prisma.$transaction(async (tx) => {
      const v = await commit(
        tx,
        user,
        t,
        expectedVersion,
        {
          accountableAssigneeId: accountable,
          needsReassignment: accountable ? false : t.needsReassignment,
        },
        "task.assign",
        {
          assignees: { from: before, to: [...ids].sort() },
          accountable: { from: t.accountableAssigneeId, to: accountable },
        },
      );
      await tx.taskAssignee.deleteMany({ where: { taskId: t.id, userId: { notIn: ids } } });
      await tx.taskAssignee.createMany({
        data: ids.map((userId) => ({ orgId: t.orgId, taskId: t.id, userId })),
        skipDuplicates: true,
      });
      // §7.3 / §14: follow-ups of anyone who stops being responsible move to the new
      // accountable assignee.
      const movers = new Set(before.filter((id) => !ids.includes(id)));
      if (t.accountableAssigneeId && t.accountableAssigneeId !== accountable)
        movers.add(t.accountableAssigneeId);
      if (accountable) movers.delete(accountable);
      for (const from of movers) await moveFollowUps(tx, t.id, from, accountable);
      await notify(tx, {
        orgId: t.orgId,
        kind: "assignment",
        actorId: user.id,
        recipients: ids.filter((id) => !before.includes(id)),
        workspaceId: t.project.workspaceId,
        taskId: t.id,
        title: `${user.name} assigned you ${t.project.key}-${t.number}`,
        body: t.title,
        url: `/tasks/${t.id}`,
      });
      return v;
    });
    return { version };
  });
}

// ------------------------------------------------------------------ workflow (§4)

export interface MoveOptions {
  reason?: string | null;
  /** Workspace Manager / Admin override of open dependencies (needs a reason). */
  override?: boolean;
}

export async function moveTask(
  user: CurrentUser,
  taskId: string,
  expectedVersion: number,
  toStatusId: string,
  opts: MoveOptions = {},
): Promise<TaskResult<{ status: string; approvalRequested?: boolean }>> {
  return run(async () => {
    const t = await loadEditable(user, taskId);
    const ws = t.project.workspace;
    const key = `${t.project.key}-${t.number}`;
    const [statuses, moves] = await Promise.all([
      prisma.status.findMany({ where: { workspaceId: ws.id } }),
      prisma.statusMove.findMany({ where: { fromStatusId: t.statusId }, include: { to: true } }),
    ]);
    const to = statuses.find((s) => s.id === toStatusId);
    if (!to) return refuse("Choose a status from this workspace.", "INVALID");
    const previous = t.previousStatusId ? statuses.find((s) => s.id === t.previousStatusId) : null;

    const [openBlockers, openRequiredSubtasks, logged] = await Promise.all([
      prisma.taskDependency.count({
        where: {
          blockedTaskId: t.id,
          blocking: { deletedAt: null, status: { category: { in: OPEN } } },
        },
      }),
      prisma.task.count({
        where: {
          parentId: t.id,
          deletedAt: null,
          isRequired: true,
          status: { category: { in: OPEN } },
        },
      }),
      prisma.timeEntry.findMany({
        where: { taskId: t.id, deletedAt: null, state: { not: "REJECTED" } },
        select: { startedAt: true, endedAt: true },
      }),
    ]);
    const trackingApplies = await trackingForTask(prisma, t.id);
    const now = Date.now();
    const loggedMin =
      logged.reduce((s, e) => s + ((e.endedAt?.getTime() ?? now) - e.startedAt.getTime()), 0) /
      60_000;
    const managerOverride = !!opts.override && isManagerOf(user, ws.id);

    const result = checkTransition({
      from: { name: t.status.name, category: t.status.category },
      to: { name: to.name, category: to.category },
      allowedTargets: moves.map((m) => m.to.name),
      previousStatusName: previous?.name ?? null,
      reason: opts.reason ?? null,
      reviewRequired: ws.reviewRequired,
      // §5.1: estimates and overrun reasons are required only where tracking applies.
      trackingApplies,
      hasEstimate: t.estimateCurrentMin !== null,
      openBlockers,
      openRequiredSubtasks,
      overEstimate:
        trackingApplies && t.estimateCurrentMin !== null && loggedMin > t.estimateCurrentMin,
      hasOverrunReason: !!t.overrunReason,
      managerOverride,
    });
    // The rule code lets the UI offer the right next step (reason, override, overrun note).
    if (!result.ok) return refuse(result.message, "RULE", { rule: result.code });

    if (result.requiresApproval) {
      // §4.3 / §7.4: approval by the reporter or a workspace manager, never by whoever did the work.
      const assignees = t.assignees.map((a) => a.userId);
      const asReporter = t.reporterId === user.id;
      const asManager = isManagerOf(user, ws.id);
      const eligible =
        ws.approverMode === "REPORTER"
          ? asReporter
          : ws.approverMode === "MANAGER"
            ? asManager
            : asReporter || asManager;
      if (!eligible || assignees.includes(user.id)) {
        // §7.4: instead of a refusal, the move becomes a request. Nobody approves their own
        // work, so the requester and the assignees are never approvers.
        await prisma.$transaction((tx) =>
          requestApproval(tx, {
            orgId: t.orgId,
            workspaceId: ws.id,
            taskId: t.id,
            requesterId: user.id,
            kind: "TASK_COMPLETION",
            exclude: [user.id, ...assignees],
            payload: { toStatusId: to.id },
            note: opts.reason ?? null,
            title: `${user.name} asks to mark ${key} as done`,
            taskKey: key,
          }),
        );
        return { version: t.version, status: t.status.name, approvalRequested: true };
      }
    }

    const nowDate = new Date();
    const data: Prisma.TaskUncheckedUpdateManyInput = { statusId: to.id };
    if (to.category === "PAUSED" && t.status.category !== "PAUSED")
      data.previousStatusId = t.statusId;
    if (t.status.category === "PAUSED" && to.category !== "PAUSED") data.previousStatusId = null;
    if (to.name === "Blocked") data.blockedReason = opts.reason?.trim().slice(0, 2000) ?? null;
    if (t.status.category === "PAUSED") data.blockedReason = null;
    if (to.category === "ACTIVE" && !t.firstActiveAt) data.firstActiveAt = nowDate;
    if (to.category === "DONE") data.completedAt = nowDate;
    if (result.incrementCycle) {
      data.cycle = { increment: 1 };
      data.completedAt = null;
    }

    const version = await prisma.$transaction(async (tx) => {
      const v = await commit(tx, user, t, expectedVersion, data, "task.move", {
        from: t.status.name,
        to: to.name,
        kind: result.kind,
        reason: opts.reason ?? null,
        override: managerOverride && (openBlockers > 0 || openRequiredSubtasks > 0),
      });
      if (result.stopTimers) {
        await stopTimersOnTasks(tx, [t.id], nowDate);
      }
      if (to.category === "DONE" && t.recurrenceMode === "COMPLETION") {
        await createNextOccurrence(tx, t.id, user.id);
      }
      if (to.category === "DONE" || to.category === "CANCELLED") {
        // §7.3: follow-ups end with the task. A pending completion request is settled by
        // this move (an eligible approver did it), any other pending request lapses.
        await cancelFollowUpsForTask(tx, t.id);
        if (to.category === "DONE")
          await tx.approval.updateMany({
            where: { taskId: t.id, kind: "TASK_COMPLETION", state: "PENDING" },
            data: { state: "APPROVED", decidedById: user.id, decidedAt: nowDate },
          });
        await cancelApprovals(tx, t.id);
      }
      await notify(tx, {
        orgId: t.orgId,
        kind: "status",
        actorId: user.id,
        recipients: [t.reporterId, ...t.assignees.map((a) => a.userId)],
        workspaceId: ws.id,
        taskId: t.id,
        title: `${user.name} moved ${key} to ${to.name}`,
        body: t.title,
        url: `/tasks/${t.id}`,
      });
      return v;
    });
    return { version, status: to.name };
  });
}

// ------------------------------------------------------------------ checklist

export async function addChecklistItem(
  user: CurrentUser,
  taskId: string,
  text: string,
): Promise<TaskResult<{ id: string }>> {
  return run(async () => {
    const t = await loadEditable(user, taskId);
    const clean = text.trim().slice(0, 500);
    if (!clean) refuse("Write the checklist item first.", "INVALID");
    const max = await prisma.checklistItem.aggregate({
      where: { taskId: t.id },
      _max: { position: true },
    });
    const item = await prisma.$transaction(async (tx) => {
      const it = await tx.checklistItem.create({
        data: {
          orgId: t.orgId,
          taskId: t.id,
          text: clean,
          position: (max._max.position ?? -1) + 1,
        },
      });
      await recordEvent(tx, {
        orgId: t.orgId,
        workspaceId: t.project.workspaceId,
        actorId: user.id,
        action: "task.checklist_add",
        entityType: "task",
        entityId: t.id,
        changes: { text: clean },
        source: "WEB",
      });
      return it;
    });
    return { version: t.version, id: item.id };
  });
}

export async function updateChecklistItem(
  user: CurrentUser,
  taskId: string,
  itemId: string,
  patch: { text?: string; done?: boolean; remove?: boolean },
): Promise<TaskResult> {
  return run(async () => {
    const t = await loadEditable(user, taskId);
    const item = await prisma.checklistItem.findFirst({ where: { id: itemId, taskId: t.id } });
    if (!item) return refuse("That checklist item was removed.", "NOT_FOUND");
    await prisma.$transaction(async (tx) => {
      if (patch.remove) await tx.checklistItem.delete({ where: { id: item.id } });
      else
        await tx.checklistItem.update({
          where: { id: item.id },
          data: {
            ...(patch.text !== undefined
              ? { text: patch.text.trim().slice(0, 500) || item.text }
              : {}),
            ...(patch.done !== undefined ? { done: patch.done } : {}),
          },
        });
      await recordEvent(tx, {
        orgId: t.orgId,
        workspaceId: t.project.workspaceId,
        actorId: user.id,
        action: patch.remove ? "task.checklist_remove" : "task.checklist_update",
        entityType: "task",
        entityId: t.id,
        changes: {
          item: item.text,
          ...(patch.done !== undefined ? { done: { from: item.done, to: patch.done } } : {}),
        },
        source: "WEB",
      });
    });
    return { version: t.version };
  });
}

// ------------------------------------------------------------------ dependencies & relations

/** §2.2: links cannot cross into or out of a restricted workspace. */
function crossesRestricted(a: TaskForWrite, b: TaskForWrite): boolean {
  const ra = a.project.workspace.visibility === "RESTRICTED";
  const rb = b.project.workspace.visibility === "RESTRICTED";
  return (ra || rb) && a.project.workspaceId !== b.project.workspaceId;
}

export async function addDependency(
  user: CurrentUser,
  blockingId: string,
  blockedId: string,
): Promise<TaskResult> {
  return run(async () => {
    const blocked = await loadEditable(user, blockedId);
    const blocking = await loadEditable(user, blockingId).catch(() =>
      refuse("Choose a task you can see.", "NOT_FOUND"),
    );
    if (blocking.orgId !== blocked.orgId)
      refuse("Choose a task from your organisation.", "INVALID");
    if (crossesRestricted(blocking, blocked))
      refuse(
        "Tasks in a restricted workspace can only depend on tasks in the same workspace.",
        "RULE",
      );
    const cycle = await createsCycle(blocking.id, blocked.id, async (id) =>
      (
        await prisma.taskDependency.findMany({
          where: { blockedTaskId: id },
          select: { blockingTaskId: true },
        })
      ).map((d) => d.blockingTaskId),
    );
    if (cycle)
      refuse("That would create a loop: these tasks would wait for each other forever.", "RULE");
    await prisma.$transaction(async (tx) => {
      await tx.taskDependency
        .create({
          data: { orgId: blocked.orgId, blockingTaskId: blocking.id, blockedTaskId: blocked.id },
        })
        .catch(() => refuse("That dependency already exists.", "INVALID"));
      await recordEvent(tx, {
        orgId: blocked.orgId,
        workspaceId: blocked.project.workspaceId,
        actorId: user.id,
        action: "task.dependency_add",
        entityType: "task",
        entityId: blocked.id,
        changes: { blockedBy: blocking.id },
        source: "WEB",
      });
    });
    return { version: blocked.version };
  });
}

export async function removeDependency(
  user: CurrentUser,
  blockingId: string,
  blockedId: string,
): Promise<TaskResult> {
  return run(async () => {
    const blocked = await loadEditable(user, blockedId);
    await prisma.$transaction(async (tx) => {
      const { count } = await tx.taskDependency.deleteMany({
        where: { blockingTaskId: blockingId, blockedTaskId: blocked.id },
      });
      if (count)
        await recordEvent(tx, {
          orgId: blocked.orgId,
          workspaceId: blocked.project.workspaceId,
          actorId: user.id,
          action: "task.dependency_remove",
          entityType: "task",
          entityId: blocked.id,
          changes: { blockedBy: blockingId },
          source: "WEB",
        });
    });
    return { version: blocked.version };
  });
}

export async function setRelated(
  user: CurrentUser,
  taskId: string,
  otherId: string,
  related: boolean,
): Promise<TaskResult> {
  return run(async () => {
    const a = await loadEditable(user, taskId);
    const b = await loadEditable(user, otherId).catch(() =>
      refuse("Choose a task you can see.", "NOT_FOUND"),
    );
    if (a.id === b.id) refuse("A task can’t be related to itself.", "INVALID");
    if (crossesRestricted(a, b))
      refuse("Tasks in a restricted workspace can only be linked within that workspace.", "RULE");
    const [x, y] = a.id < b.id ? [a.id, b.id] : [b.id, a.id];
    await prisma.$transaction(async (tx) => {
      if (related)
        await tx.taskRelation.upsert({
          where: { taskAId_taskBId: { taskAId: x, taskBId: y } },
          create: { orgId: a.orgId, taskAId: x, taskBId: y },
          update: {},
        });
      else await tx.taskRelation.deleteMany({ where: { taskAId: x, taskBId: y } });
      await recordEvent(tx, {
        orgId: a.orgId,
        workspaceId: a.project.workspaceId,
        actorId: user.id,
        action: related ? "task.relate" : "task.unrelate",
        entityType: "task",
        entityId: a.id,
        changes: { other: b.id },
        source: "WEB",
      });
    });
    return { version: a.version };
  });
}

// ------------------------------------------------------------------ labels & custom fields

export async function setLabels(
  user: CurrentUser,
  taskId: string,
  names: string[],
): Promise<TaskResult> {
  return run(async () => {
    const t = await loadEditable(user, taskId);
    const clean = [...new Set(names.map((n) => n.trim().slice(0, 40)).filter(Boolean))].slice(
      0,
      20,
    );
    await prisma.$transaction(async (tx) => {
      const labels = [];
      for (const name of clean) {
        labels.push(
          await tx.label.upsert({
            where: { workspaceId_name: { workspaceId: t.project.workspaceId, name } },
            create: { orgId: t.orgId, workspaceId: t.project.workspaceId, name },
            update: {},
          }),
        );
      }
      const before = await tx.taskLabel.findMany({
        where: { taskId: t.id },
        include: { label: true },
      });
      await tx.taskLabel.deleteMany({
        where: { taskId: t.id, labelId: { notIn: labels.map((l) => l.id) } },
      });
      await tx.taskLabel.createMany({
        data: labels.map((l) => ({ orgId: t.orgId, taskId: t.id, labelId: l.id })),
        skipDuplicates: true,
      });
      await recordEvent(tx, {
        orgId: t.orgId,
        workspaceId: t.project.workspaceId,
        actorId: user.id,
        action: "task.labels",
        entityType: "task",
        entityId: t.id,
        changes: { from: before.map((b) => b.label.name).sort(), to: [...clean].sort() },
        source: "WEB",
      });
    });
    return { version: t.version };
  });
}

export async function setFieldValue(
  user: CurrentUser,
  taskId: string,
  fieldId: string,
  raw: unknown,
): Promise<TaskResult> {
  return run(async () => {
    const t = await loadEditable(user, taskId);
    const field = await prisma.customField.findFirst({
      where: { id: fieldId, workspaceId: t.project.workspaceId, archivedAt: null },
    });
    if (!field) return refuse("That field isn’t used in this workspace.", "NOT_FOUND");
    const members =
      field.type === "PERSON" ? await workspaceMemberIds(t.project.workspaceId) : null;
    const r = validateFieldValue(
      field.type as FieldType,
      (field.options as unknown as FieldOption[]) ?? [],
      raw,
      (id) => !!members?.has(id),
    );
    if (!r.ok) return refuse(r.error, "INVALID");
    const before = await prisma.taskFieldValue.findUnique({
      where: { taskId_fieldId: { taskId: t.id, fieldId: field.id } },
    });
    await prisma.$transaction(async (tx) => {
      if (r.value === null)
        await tx.taskFieldValue.deleteMany({ where: { taskId: t.id, fieldId: field.id } });
      else
        await tx.taskFieldValue.upsert({
          where: { taskId_fieldId: { taskId: t.id, fieldId: field.id } },
          create: {
            orgId: t.orgId,
            taskId: t.id,
            fieldId: field.id,
            value: r.value as Prisma.InputJsonValue,
          },
          update: { value: r.value as Prisma.InputJsonValue },
        });
      await recordEvent(tx, {
        orgId: t.orgId,
        workspaceId: t.project.workspaceId,
        actorId: user.id,
        action: "task.field",
        entityType: "task",
        entityId: t.id,
        changes: {
          field: field.name,
          from: before?.value ?? null,
          to: r.value,
        } as Prisma.InputJsonValue,
        source: "WEB",
      });
    });
    return { version: t.version };
  });
}

// ------------------------------------------------------------------ Trash (§3.2, §3.3)

async function subtreeIds(rootId: string): Promise<string[]> {
  const ids = [rootId];
  for (let i = 0; i < ids.length && ids.length < 5000; i++) {
    const kids = await prisma.task.findMany({ where: { parentId: ids[i]! }, select: { id: true } });
    ids.push(...kids.map((k) => k.id));
  }
  return ids;
}

export async function trashTask(
  user: CurrentUser,
  taskId: string,
): Promise<TaskResult<{ count: number }>> {
  return run(async () => {
    const t = await loadEditable(user, taskId);
    const ids = await subtreeIds(t.id);
    const batch = randomUUID();
    const now = new Date();
    await prisma.$transaction(async (tx) => {
      // Already-trashed descendants keep their own batch, so they don't come back with this one.
      await tx.task.updateMany({
        where: { id: { in: ids }, deletedAt: null },
        data: { deletedAt: now, deletedBatchId: batch, version: { increment: 1 } },
      });
      await stopTimersOnTasks(tx, ids, now);
      await recordEvent(tx, {
        orgId: t.orgId,
        workspaceId: t.project.workspaceId,
        actorId: user.id,
        action: "task.trash",
        entityType: "task",
        entityId: t.id,
        changes: { batch, count: ids.length },
        source: "WEB",
      });
    });
    return { version: t.version + 1, count: ids.length };
  });
}

export async function restoreTask(
  user: CurrentUser,
  taskId: string,
): Promise<TaskResult<{ count: number; toRoot: boolean }>> {
  return run(async () => {
    const t = await loadEditable(user, taskId, { includeDeleted: true });
    if (!t.deletedAt || !t.deletedBatchId) refuse("This task isn’t in Trash.", "INVALID");
    if (t.project.archivedAt) refuse("Its project is archived. Restore the project first.", "RULE");
    // Edge case §13: if the parent is gone (trashed separately or purged), restore to the project root.
    let toRoot = false;
    if (t.parentId) {
      const parent = await prisma.task.findUnique({
        where: { id: t.parentId },
        select: { deletedAt: true, deletedBatchId: true },
      });
      toRoot = !parent || (!!parent.deletedAt && parent.deletedBatchId !== t.deletedBatchId);
    }
    const res = await prisma.$transaction(async (tx) => {
      const r = await tx.task.updateMany({
        where: { deletedBatchId: t.deletedBatchId, purgedAt: null },
        data: { deletedAt: null, deletedBatchId: null, version: { increment: 1 } },
      });
      if (toRoot) await tx.task.update({ where: { id: t.id }, data: { parentId: null } });
      await recordEvent(tx, {
        orgId: t.orgId,
        workspaceId: t.project.workspaceId,
        actorId: user.id,
        action: "task.restore",
        entityType: "task",
        entityId: t.id,
        changes: { count: r.count, toRoot },
        source: "WEB",
      });
      return r;
    });
    return { version: t.version + 1, count: res.count, toRoot };
  });
}

/** Worker job: erase tasks that have been in Trash for 30 days (rows stay for logged time). */
export async function purgeTrash(now = new Date(), days = 30): Promise<number> {
  const cutoff = new Date(now.getTime() - days * 86_400_000);
  const old = await prisma.task.findMany({
    where: { deletedAt: { lt: cutoff }, purgedAt: null },
    select: { id: true, orgId: true, project: { select: { workspaceId: true } } },
    take: 500,
  });
  for (const t of old) {
    await prisma.$transaction(async (tx) => {
      await tx.checklistItem.deleteMany({ where: { taskId: t.id } });
      await tx.taskLabel.deleteMany({ where: { taskId: t.id } });
      await tx.taskFieldValue.deleteMany({ where: { taskId: t.id } });
      await tx.taskDependency.deleteMany({
        where: { OR: [{ blockingTaskId: t.id }, { blockedTaskId: t.id }] },
      });
      await tx.taskRelation.deleteMany({ where: { OR: [{ taskAId: t.id }, { taskBId: t.id }] } });
      await tx.taskAssignee.deleteMany({ where: { taskId: t.id } });
      await tx.descriptionRevision.deleteMany({ where: { taskId: t.id } });
      await tx.task.update({
        where: { id: t.id },
        data: {
          title: "Deleted task",
          description: Prisma.DbNull,
          descriptionText: "",
          blockedReason: null,
          overrunReason: null,
          recurrenceRule: Prisma.DbNull,
          recurrenceMode: null,
          purgedAt: now,
        },
      });
      await recordEvent(tx, {
        orgId: t.orgId,
        workspaceId: t.project.workspaceId,
        actorId: null,
        action: "task.purge",
        entityType: "task",
        entityId: t.id,
        source: "SYSTEM",
      });
    });
  }
  return old.length;
}

// ------------------------------------------------------------------ duplicate & archive

export async function duplicateTask(
  user: CurrentUser,
  taskId: string,
): Promise<TaskResult<{ id: string; key: string }>> {
  // Never let a malformed id fall through to an unfiltered query.
  if (!isUuid(taskId)) return { ok: false, error: "This task doesn’t exist.", code: "NOT_FOUND" };
  const src = await prisma.task.findFirst({
    where: { id: taskId, ...taskWhere(user.actor) },
    include: {
      assignees: true,
      checklist: true,
      labels: { include: { label: true } },
      fieldValues: true,
    },
  });
  if (!src) return { ok: false, error: "This task doesn’t exist.", code: "NOT_FOUND" };
  const r = await createTask(user, {
    projectId: src.projectId,
    title: `${src.title} (copy)`,
    parentId: src.parentId,
    statusId: null,
    priority: src.priority,
    assigneeIds: src.assignees.map((a) => a.userId),
    description: src.description,
    estimateMin: src.estimateCurrentMin,
  });
  if (!r.ok) return r;
  await prisma.$transaction(async (tx) => {
    await tx.checklistItem.createMany({
      data: src.checklist.map((c) => ({
        orgId: src.orgId,
        taskId: r.id,
        text: c.text,
        position: c.position,
        done: false,
      })),
    });
    await tx.taskLabel.createMany({
      data: src.labels.map((l) => ({ orgId: src.orgId, taskId: r.id, labelId: l.labelId })),
    });
    await tx.taskFieldValue.createMany({
      data: src.fieldValues.map((f) => ({
        orgId: src.orgId,
        taskId: r.id,
        fieldId: f.fieldId,
        value: f.value as Prisma.InputJsonValue,
      })),
    });
  });
  return r;
}

export async function setArchived(
  user: CurrentUser,
  taskId: string,
  expectedVersion: number,
  archived: boolean,
): Promise<TaskResult> {
  return run(async () => {
    const t = await loadEditable(user, taskId);
    const version = await prisma.$transaction((tx) =>
      commit(
        tx,
        user,
        t,
        expectedVersion,
        { archivedAt: archived ? new Date() : null },
        archived ? "task.archive" : "task.unarchive",
        {},
      ),
    );
    return { version };
  });
}

// ------------------------------------------------------------------ recurrence (§3.4)

export async function setRecurrence(
  user: CurrentUser,
  taskId: string,
  expectedVersion: number,
  rawRule: unknown,
  mode: "SCHEDULE" | "COMPLETION" | null,
): Promise<TaskResult> {
  return run(async () => {
    const t = await loadEditable(user, taskId);
    if (!mode || rawRule === null) {
      const version = await prisma.$transaction((tx) =>
        commit(
          tx,
          user,
          t,
          expectedVersion,
          { recurrenceRule: Prisma.DbNull, recurrenceMode: null, nextOccurrenceAt: null },
          "task.recurrence",
          { to: null },
        ),
      );
      return { version };
    }
    const rule = parseRule(rawRule);
    if (!rule) return refuse("Choose how often it repeats.", "INVALID");
    if (!t.dueAt) refuse("Set a due date first: occurrences repeat from it.", "RULE");
    const tz = t.project.workspace.timezone;
    const next = nextOccurrence(localDate(t.dueAt!, tz), rule);
    const version = await prisma.$transaction((tx) =>
      commit(
        tx,
        user,
        t,
        expectedVersion,
        {
          recurrenceRule: rule as unknown as Prisma.InputJsonValue,
          recurrenceMode: mode,
          recurrenceSeriesId: t.recurrenceSeriesId ?? t.id,
          // On schedule: create the next one at the start of its day (workspace timezone).
          nextOccurrenceAt: mode === "SCHEDULE" ? startOfLocalDay(next, tz) : null,
        },
        "task.recurrence",
        { rule, mode },
      ),
    );
    return { version };
  });
}

function startOfLocalDay(date: string, tz: string): Date {
  const endPrev = dueInstant(date, tz); // 23:59:59.999 of `date`
  return new Date(endPrev.getTime() - 86_400_000 + 1);
}

/**
 * Create the next occurrence of a recurring task. Idempotent: the series moves to the new
 * task in the same transaction, so a retried job finds nothing left to do.
 */
export async function createNextOccurrence(
  tx: Prisma.TransactionClient,
  taskId: string,
  actorId: string | null,
): Promise<string | null> {
  const src = await tx.task.findUnique({
    where: { id: taskId },
    include: {
      project: { include: { workspace: true } },
      assignees: true,
      checklist: true,
      labels: true,
      fieldValues: true,
      subtasks: { where: { deletedAt: null } },
    },
  });
  const rule = src ? parseRule(src.recurrenceRule) : null;
  if (!src || !rule || !src.recurrenceMode || !src.dueAt || src.deletedAt) return null;
  const claimed = await tx.task.updateMany({
    where: { id: src.id, recurrenceMode: src.recurrenceMode },
    data: { recurrenceMode: null, nextOccurrenceAt: null },
  });
  if (claimed.count !== 1) return null;

  const tz = src.project.workspace.timezone;
  const date = nextOccurrence(localDate(src.dueAt, tz), rule);
  const startStatus = await tx.status.findFirst({
    where: { workspaceId: src.project.workspaceId, category: "NOT_STARTED" },
    orderBy: { position: "desc" },
  });
  const n = await nextNumber(tx, src.projectId);
  const following = nextOccurrence(date, rule);
  const created = await tx.task.create({
    data: {
      orgId: src.orgId,
      projectId: src.projectId,
      parentId: src.parentId,
      number: n,
      title: src.title,
      description: (src.description ?? undefined) as Prisma.InputJsonValue | undefined,
      descriptionText: src.descriptionText,
      statusId: startStatus!.id,
      priority: src.priority,
      reporterId: src.reporterId,
      accountableAssigneeId: src.accountableAssigneeId,
      dueAt: dueInstant(date, tz),
      estimateBaselineMin: src.estimateCurrentMin,
      estimateCurrentMin: src.estimateCurrentMin,
      recurrenceRule: rule as unknown as Prisma.InputJsonValue,
      recurrenceMode: src.recurrenceMode,
      recurrenceSeriesId: src.recurrenceSeriesId ?? src.id,
      nextOccurrenceAt: src.recurrenceMode === "SCHEDULE" ? startOfLocalDay(following, tz) : null,
      assignees: { create: src.assignees.map((a) => ({ orgId: src.orgId, userId: a.userId })) },
      // Fresh copy: checklist reset (§3.4).
      checklist: {
        create: src.checklist.map((c) => ({
          orgId: src.orgId,
          text: c.text,
          position: c.position,
          done: false,
        })),
      },
      labels: { create: src.labels.map((l) => ({ orgId: src.orgId, labelId: l.labelId })) },
      fieldValues: {
        create: src.fieldValues.map((f) => ({
          orgId: src.orgId,
          fieldId: f.fieldId,
          value: f.value as Prisma.InputJsonValue,
        })),
      },
    },
  });
  // Subtasks are copied fresh, not started.
  for (const sub of src.subtasks) {
    const sn = await nextNumber(tx, src.projectId);
    await tx.task.create({
      data: {
        orgId: src.orgId,
        projectId: src.projectId,
        parentId: created.id,
        number: sn,
        title: sub.title,
        statusId: startStatus!.id,
        priority: sub.priority,
        reporterId: sub.reporterId,
        isRequired: sub.isRequired,
      },
    });
  }
  await recordEvent(tx, {
    orgId: src.orgId,
    workspaceId: src.project.workspaceId,
    actorId,
    action: "task.recur",
    entityType: "task",
    entityId: created.id,
    changes: { from: src.id, due: date },
    source: actorId ? "WEB" : "SYSTEM",
  });
  return created.id;
}

/** Worker job: create scheduled occurrences that are due. */
export async function runScheduledRecurrences(now = new Date()): Promise<number> {
  const due = await prisma.task.findMany({
    where: { recurrenceMode: "SCHEDULE", nextOccurrenceAt: { lte: now }, deletedAt: null },
    select: { id: true },
    take: 200,
  });
  let created = 0;
  for (const t of due) {
    const id = await prisma.$transaction((tx) => createNextOccurrence(tx, t.id, null));
    if (id) created += 1;
  }
  return created;
}

// ------------------------------------------------------------------ approvals (§7.4)

/**
 * Apply an approved request inside the approval's transaction. Throws "REFUSED:<message>"
 * when the task moved on in the meantime, which rolls the decision back.
 */
export async function applyApproval(
  tx: Prisma.TransactionClient,
  approval: { id?: string; kind: string; taskId: string | null; payload: unknown },
  approver: CurrentUser,
): Promise<void> {
  const t = await tx.task.findUnique({
    where: { id: approval.taskId ?? "" },
    include: { status: true, project: true },
  });
  if (!t || t.deletedAt) throw new Error("REFUSED:This task no longer exists.");
  const payload = (approval.payload ?? {}) as Record<string, unknown>;
  const bump = async (
    data: Prisma.TaskUncheckedUpdateManyInput,
    action: string,
    changes: object,
  ) => {
    await tx.task.update({ where: { id: t.id }, data: { ...data, version: { increment: 1 } } });
    await recordEvent(tx, {
      orgId: t.orgId,
      workspaceId: t.project.workspaceId,
      actorId: approver.id,
      action,
      entityType: "task",
      entityId: t.id,
      changes: { ...changes, via: "approval" } as Prisma.InputJsonValue,
      source: "WEB",
    });
  };
  if (approval.kind === "TASK_COMPLETION") {
    if (t.status.category !== "REVIEW")
      throw new Error("REFUSED:This task is no longer in review, so it can’t be approved as done.");
    const done =
      (typeof payload.toStatusId === "string" &&
        (await tx.status.findFirst({
          where: { id: payload.toStatusId, workspaceId: t.project.workspaceId, category: "DONE" },
        }))) ||
      (await tx.status.findFirst({
        where: { workspaceId: t.project.workspaceId, category: "DONE" },
        orderBy: { position: "asc" },
      }));
    if (!done) throw new Error("REFUSED:This workspace has no Done status.");
    const now = new Date();
    await bump({ statusId: done.id, completedAt: now }, "task.move", {
      from: t.status.name,
      to: done.name,
      kind: "APPROVED",
    });
    await stopTimersOnTasks(tx, [t.id], now);
    await cancelFollowUpsForTask(tx, t.id);
    if (t.recurrenceMode === "COMPLETION") await createNextOccurrence(tx, t.id, approver.id);
    return;
  }
  if (approval.kind === "ESTIMATE_CHANGE") {
    const to = payload.to;
    if (to !== null && (typeof to !== "number" || !Number.isInteger(to) || to < 1))
      throw new Error("REFUSED:The requested estimate is not valid.");
    await bump(
      {
        estimateCurrentMin: to as number | null,
        estimateVersion: { increment: 1 },
        ...(t.estimateBaselineMin === null && typeof to === "number"
          ? { estimateBaselineMin: to }
          : {}),
      },
      "task.update",
      { estimateCurrentMin: { from: t.estimateCurrentMin, to } },
    );
    await recordEstimateChange(
      tx,
      t,
      t.estimateCurrentMin,
      to as number | null,
      approver.id,
      approval.id ?? null,
    );
    return;
  }
  if (approval.kind === "MANUAL_TIME") {
    const entryId = typeof payload.entryId === "string" ? payload.entryId : "";
    const done = await tx.timeEntry.updateMany({
      where: { id: entryId, taskId: t.id, state: "PENDING", deletedAt: null },
      data: { state: "APPROVED" },
    });
    if (done.count !== 1) throw new Error("REFUSED:This time entry was changed or removed.");
    await recordEvent(tx, {
      orgId: t.orgId,
      workspaceId: t.project.workspaceId,
      actorId: approver.id,
      action: "time.approve",
      entityType: "time_entry",
      entityId: entryId,
      changes: { taskId: t.id, via: "approval" },
      source: "WEB",
    });
    return;
  }
  throw new Error("REFUSED:This kind of approval arrives with time tracking.");
}

/** §5.2: every estimate change is kept, with who made it and the approval if there was one. */
async function recordEstimateChange(
  tx: Prisma.TransactionClient,
  t: { id: string; orgId: string },
  fromMin: number | null,
  toMin: number | null,
  actorId: string,
  approvalId: string | null,
) {
  await tx.estimateChange.create({
    data: { orgId: t.orgId, taskId: t.id, fromMin, toMin, actorId, approvalId },
  });
}

// ------------------------------------------------------------------ description history (§6.3)

/** Edits by the same person within this window update one version instead of adding many. */
const REVISION_MERGE_MS = 10 * 60_000;

/**
 * Keep the description's version history. The first edit also stores the version it replaced
 * (descriptions written before history existed). Rapid saves by one person (autosave while
 * typing) collapse into one version.
 */
export async function saveDescriptionRevision(
  tx: Prisma.TransactionClient,
  r: {
    orgId: string;
    taskId: string;
    authorId: string;
    previous: { doc: unknown; text: string; at: Date };
    /** The version a task was created with is kept as is, never merged into. */
    taskCreatedAt?: Date;
    doc: unknown;
    text: string;
    now?: Date;
  },
) {
  const now = r.now ?? new Date();
  const last = await tx.descriptionRevision.findFirst({
    where: { taskId: r.taskId },
    orderBy: { createdAt: "desc" },
  });
  const json = (d: unknown) =>
    d === null || d === undefined ? Prisma.DbNull : (d as Prisma.InputJsonValue);
  if (!last && r.previous.text.trim()) {
    await tx.descriptionRevision.create({
      data: {
        orgId: r.orgId,
        taskId: r.taskId,
        authorId: null,
        doc: json(r.previous.doc),
        text: r.previous.text,
        createdAt: r.previous.at,
      },
    });
  }
  if (
    last &&
    last.authorId === r.authorId &&
    last.createdAt.getTime() !== r.taskCreatedAt?.getTime() &&
    now.getTime() - last.createdAt.getTime() < REVISION_MERGE_MS
  ) {
    await tx.descriptionRevision.update({
      where: { id: last.id },
      data: { doc: json(r.doc), text: r.text, createdAt: now },
    });
    return;
  }
  await tx.descriptionRevision.create({
    data: {
      orgId: r.orgId,
      taskId: r.taskId,
      authorId: r.authorId,
      doc: json(r.doc),
      text: r.text,
      createdAt: now,
    },
  });
}

/** Read queries for pages. Every query is filtered by the viewer's access (src/server/access.ts). */
import { Prisma } from "@prisma/client";
import { can } from "@/lib/auth/policy";
import { describeRule, parseRule } from "@/lib/domain/recurrence";
import { localDate } from "@/lib/domain/timer";
import type { StatusCategory } from "@/lib/domain/workflow";
import {
  initialsOf,
  type LinkedTask,
  type NavProject,
  type NavWorkspace,
  type Person,
  type StatusOption,
  type TaskDetail,
  type TaskView,
  type Workflow,
} from "@/lib/types";
import { commentWhere, isUuid, projectWhere, taskWhere, workspaceWhere } from "./access";
import { prisma } from "./db";
import type { CurrentUser } from "./session";
import { projectFinish } from "./time/entries";
import { trackingForTask } from "./time/tracking";

const taskInclude = {
  status: true,
  project: {
    include: { workspace: { select: { id: true, name: true, timezone: true, visibility: true } } },
  },
  assignees: { include: { user: { select: { id: true, name: true } } } },
  timeEntries: {
    where: { deletedAt: null, state: { not: "REJECTED" } },
    select: { startedAt: true, endedAt: true },
  },
  subtasks: { where: { deletedAt: null }, select: { status: { select: { category: true } } } },
  checklist: { select: { done: true } },
  labels: { include: { label: { select: { name: true } } } },
} satisfies Prisma.TaskInclude;

type TaskRow = Prisma.TaskGetPayload<{ include: typeof taskInclude }>;

const person = (u: { id: string; name: string }): Person => ({
  id: u.id,
  name: u.name,
  initials: initialsOf(u.name),
});
const OPEN: StatusCategory[] = ["NOT_STARTED", "ACTIVE", "REVIEW", "PAUSED"];

function toView(t: TaskRow, openSeries: Set<string> = new Set(), now = Date.now()): TaskView {
  const loggedMs = t.timeEntries.reduce(
    (s, e) => s + ((e.endedAt?.getTime() ?? now) - e.startedAt.getTime()),
    0,
  );
  const subDone = t.subtasks.filter((s) => s.status.category === "DONE").length;
  const checkDone = t.checklist.filter((c) => c.done).length;
  const parts = t.subtasks.length + t.checklist.length;
  const tz = t.project.workspace.timezone;
  const rule = parseRule(t.recurrenceRule);
  return {
    id: t.id,
    version: t.version,
    parentId: t.parentId,
    key: `${t.project.key}-${t.number}`,
    title: t.title,
    projectId: t.projectId,
    projectName: t.project.name,
    workspaceId: t.project.workspace.id,
    workspaceName: t.project.workspace.name,
    status: t.status.name,
    statusId: t.statusId,
    previousStatusId: t.previousStatusId,
    statusCategory: t.status.category,
    priority: t.priority,
    assignees: t.assignees
      .map((a) => person(a.user))
      .sort((a, b) =>
        a.id === t.accountableAssigneeId
          ? -1
          : b.id === t.accountableAssigneeId
            ? 1
            : a.name.localeCompare(b.name),
      ),
    accountableId: t.accountableAssigneeId,
    reporterId: t.reporterId,
    due: t.dueAt ? localDate(t.dueAt, tz) : null,
    startDate: t.startDate ? t.startDate.toISOString().slice(0, 10) : null,
    estimateMin: t.estimateCurrentMin,
    loggedMin: Math.round(loggedMs / 60_000),
    labels: t.labels.map((l) => l.label.name).sort(),
    subtasks: { done: subDone, total: t.subtasks.length },
    checklist: { done: checkDone, total: t.checklist.length },
    progress:
      t.progressManual ?? (parts ? Math.round(((subDone + checkDone) / parts) * 100) : null),
    comments: 0,
    description: t.descriptionText.slice(0, 300),
    needsReassignment: t.needsReassignment,
    recurrence: rule && t.recurrenceMode ? describeRule(rule) : null,
    previousOccurrenceOpen:
      !!t.recurrenceSeriesId && openSeries.has(`${t.recurrenceSeriesId}|${t.id}`),
    archived: !!t.archivedAt,
  };
}

/** Which recurring tasks have an earlier, still-open occurrence (§3.4). */
async function openEarlierOccurrences(rows: TaskRow[]): Promise<Set<string>> {
  const series = rows.filter((r) => r.recurrenceSeriesId);
  if (!series.length) return new Set();
  const open = await prisma.task.findMany({
    where: {
      recurrenceSeriesId: { in: series.map((r) => r.recurrenceSeriesId!) },
      deletedAt: null,
      status: { category: { in: OPEN } },
    },
    select: { id: true, recurrenceSeriesId: true, number: true, projectId: true },
  });
  const out = new Set<string>();
  for (const r of series) {
    if (
      open.some(
        (o) =>
          o.recurrenceSeriesId === r.recurrenceSeriesId &&
          o.projectId === r.projectId &&
          o.number < r.number,
      )
    ) {
      out.add(`${r.recurrenceSeriesId}|${r.id}`);
    }
  }
  return out;
}

async function views(rows: TaskRow[]): Promise<TaskView[]> {
  const open = await openEarlierOccurrences(rows);
  return rows.map((r) => toView(r, open));
}

// ------------------------------------------------------------------ navigation

export async function getNav(user: CurrentUser): Promise<{
  workspaces: NavWorkspace[];
  shared: NavProject[];
  favorites: NavProject[];
  recents: LinkedTask[];
}> {
  const workspaces = await prisma.workspace.findMany({
    where: workspaceWhere(user.actor),
    orderBy: { name: "asc" },
    include: {
      projects: {
        where: { archivedAt: null },
        orderBy: { name: "asc" },
        select: { id: true, name: true, key: true },
      },
    },
  });
  const shared =
    user.orgRole === "GUEST"
      ? await prisma.project.findMany({
          where: projectWhere(user.actor),
          orderBy: { name: "asc" },
          select: { id: true, name: true, key: true },
        })
      : [];
  // §2.2: favourites and recents only ever list what the viewer can still see.
  const favIds = (
    await prisma.favorite.findMany({
      where: { userId: user.id, kind: "PROJECT" },
      select: { targetId: true },
    })
  ).map((f) => f.targetId);
  const favorites = favIds.length
    ? await prisma.project.findMany({
        where: { id: { in: favIds }, ...projectWhere(user.actor) },
        orderBy: { name: "asc" },
        select: { id: true, name: true, key: true },
      })
    : [];
  const recentRows = await prisma.recentTask.findMany({
    where: { userId: user.id },
    orderBy: { visitedAt: "desc" },
    take: 20,
    select: { taskId: true },
  });
  const recentTasks = recentRows.length
    ? await prisma.task.findMany({
        where: { id: { in: recentRows.map((r) => r.taskId) }, ...taskWhere(user.actor) },
        include: { status: true, project: { select: { key: true } } },
      })
    : [];
  const order = new Map(recentRows.map((r, i) => [r.taskId, i]));
  const recents = recentTasks
    .sort((a, b) => order.get(a.id)! - order.get(b.id)!)
    .slice(0, 5)
    .map((t) => ({
      id: t.id,
      key: `${t.project.key}-${t.number}`,
      title: t.title,
      status: t.status.name,
      statusCategory: t.status.category,
    }));
  const manages = (w: { id: string; visibility: string }) =>
    user.actor.memberships.get(w.id) === "MANAGER" ||
    ((user.orgRole === "ADMIN" || user.orgRole === "SUPER_ADMIN") && w.visibility !== "RESTRICTED");
  return {
    workspaces: workspaces.map((w) => ({
      id: w.id,
      name: w.name,
      visibility: w.visibility,
      projects: w.projects,
      canManage: manages(w),
    })),
    shared,
    favorites,
    recents,
  };
}

export async function getProject(user: CurrentUser, id: string) {
  if (!isUuid(id)) return null;
  return prisma.project.findFirst({
    where: { id, ...projectWhere(user.actor) },
    include: { workspace: { select: { id: true, name: true, visibility: true } } },
  });
}

export async function workspaceStatuses(workspaceId: string): Promise<StatusOption[]> {
  return prisma.status.findMany({
    where: { workspaceId },
    orderBy: { position: "asc" },
    select: { id: true, name: true, category: true },
  });
}

export async function getWorkflow(workspaceId: string): Promise<Workflow> {
  const [statuses, moves] = await Promise.all([
    workspaceStatuses(workspaceId),
    prisma.statusMove.findMany({
      where: { workspaceId },
      select: { fromStatusId: true, toStatusId: true },
    }),
  ]);
  const map: Record<string, string[]> = {};
  for (const m of moves) (map[m.fromStatusId] ??= []).push(m.toStatusId);
  return { statuses, moves: map };
}

/** Active members of a workspace, for assignee and person pickers. */
export async function workspaceMembers(workspaceId: string): Promise<Person[]> {
  const rows = await prisma.workspaceMembership.findMany({
    where: { workspaceId, user: { deactivatedAt: null } },
    include: { user: { select: { id: true, name: true } } },
  });
  return rows.map((m) => person(m.user)).sort((a, b) => a.name.localeCompare(b.name));
}

// ------------------------------------------------------------------ lists and views

export interface TaskFilters {
  q?: string;
  status?: string[];
  priority?: string[];
  assignee?: string[];
  label?: string[];
  dueFrom?: string;
  dueTo?: string;
  includeClosed?: boolean;
  includeArchived?: boolean;
}

export type SortKey = "number" | "due" | "priority" | "updated" | "title";

function filterWhere(f: TaskFilters): Prisma.TaskWhereInput {
  const and: Prisma.TaskWhereInput[] = [];
  if (f.status?.length) and.push({ status: { name: { in: f.status } } });
  else if (!f.includeClosed) and.push({ status: { category: { in: OPEN } } });
  if (f.priority?.length)
    and.push({
      priority: {
        in: f.priority.filter((p): p is "URGENT" | "HIGH" | "MEDIUM" | "LOW" =>
          ["URGENT", "HIGH", "MEDIUM", "LOW"].includes(p),
        ),
      },
    });
  if (f.assignee?.length) {
    const ids = f.assignee.filter((a) => a === "none" || isUuid(a));
    and.push({
      OR: [
        ...(ids.includes("none") ? [{ assignees: { none: {} } }] : []),
        { assignees: { some: { userId: { in: ids.filter((i) => i !== "none") } } } },
      ],
    });
  }
  if (f.label?.length) and.push({ labels: { some: { label: { name: { in: f.label } } } } });
  if (f.dueFrom && /^\d{4}-\d{2}-\d{2}$/.test(f.dueFrom))
    and.push({ dueAt: { gte: new Date(`${f.dueFrom}T00:00:00Z`) } });
  if (f.dueTo && /^\d{4}-\d{2}-\d{2}$/.test(f.dueTo))
    and.push({ dueAt: { lte: new Date(`${f.dueTo}T23:59:59Z`) } });
  if (!f.includeArchived) and.push({ archivedAt: null });
  if (f.q?.trim())
    and.push({
      OR: [
        { title: { contains: f.q.trim(), mode: "insensitive" } },
        { descriptionText: { contains: f.q.trim(), mode: "insensitive" } },
      ],
    });
  return and.length ? { AND: and } : {};
}

const ORDER: Record<SortKey, Prisma.TaskOrderByWithRelationInput[]> = {
  number: [{ number: "asc" }],
  due: [{ dueAt: { sort: "asc", nulls: "last" } }, { number: "asc" }],
  priority: [{ priority: "asc" }, { number: "asc" }],
  updated: [{ updatedAt: "desc" }],
  title: [{ title: "asc" }],
};

export async function listProjectTasks(
  user: CurrentUser,
  projectId: string,
  filters: TaskFilters = { includeClosed: true },
  sort: SortKey = "number",
  opts: { limit?: number; perStatus?: number } = {},
): Promise<TaskView[]> {
  const where: Prisma.TaskWhereInput = {
    AND: [{ projectId, parentId: null }, taskWhere(user.actor), filterWhere(filters)],
  };
  // §12: a large project is shown a page at a time; the board takes the first cards of each
  // column instead, so every column is filled however the tasks are spread.
  if (opts.perStatus) {
    const statuses = await prisma.task.groupBy({ by: ["statusId"], where });
    const rows = (
      await Promise.all(
        statuses.map((s) =>
          prisma.task.findMany({
            where: { AND: [where, { statusId: s.statusId }] },
            include: taskInclude,
            orderBy: ORDER[sort],
            take: opts.perStatus,
          }),
        ),
      )
    ).flat();
    return views(rows);
  }
  const rows = await prisma.task.findMany({
    where,
    include: taskInclude,
    orderBy: ORDER[sort],
    take: Math.min(opts.limit ?? PROJECT_PAGE, 5000),
  });
  return views(rows);
}

/** How many top-level tasks match, in total and per status (for "200 of 1,823", columns). */
export async function countProjectTasks(
  user: CurrentUser,
  projectId: string,
  filters: TaskFilters = { includeClosed: true },
): Promise<{ total: number; byStatus: Record<string, number> }> {
  const groups = await prisma.task.groupBy({
    by: ["statusId"],
    where: { AND: [{ projectId, parentId: null }, taskWhere(user.actor), filterWhere(filters)] },
    _count: { _all: true },
  });
  const byStatus = Object.fromEntries(groups.map((g) => [g.statusId, g._count._all]));
  return { total: groups.reduce((n, g) => n + g._count._all, 0), byStatus };
}

/** Rows shown before "Show more" in a project's table, list, calendar and timeline. */
export const PROJECT_PAGE = 200;
/** Cards shown per board column before "Show all". */
export const BOARD_COLUMN = 50;

export type Scope = "mine" | "assigned-by-me" | "overdue" | "waiting";

/** Cross-project views (§3.3): My Tasks, Assigned by Me, Overdue, Waiting on Others. */
export async function listScopedTasks(user: CurrentUser, scope: Scope): Promise<TaskView[]> {
  const open = { status: { category: { in: OPEN } } } satisfies Prisma.TaskWhereInput;
  const scopes: Record<Scope, Prisma.TaskWhereInput> = {
    mine: { ...open, assignees: { some: { userId: user.id } } },
    "assigned-by-me": {
      ...open,
      reporterId: user.id,
      assignees: { some: { userId: { not: user.id } } },
      NOT: { assignees: { some: { userId: user.id } } },
    },
    overdue: {
      ...open,
      dueAt: { lt: new Date() },
      OR: [{ assignees: { some: { userId: user.id } } }, { reporterId: user.id }],
    },
    // Mine, but held up: paused, or waiting on an open blocking task.
    waiting: {
      assignees: { some: { userId: user.id } },
      OR: [
        { status: { category: "PAUSED" } },
        {
          status: { category: { in: OPEN } },
          blockedBy: {
            some: { blocking: { deletedAt: null, status: { category: { in: OPEN } } } },
          },
        },
      ],
    },
  };
  const rows = await prisma.task.findMany({
    where: { AND: [taskWhere(user.actor), scopes[scope], { archivedAt: null }] },
    include: taskInclude,
    orderBy: [{ dueAt: { sort: "asc", nulls: "last" } }, { number: "asc" }],
    take: 1000,
  });
  return views(rows);
}

export async function listMyTasks(user: CurrentUser): Promise<TaskView[]> {
  return listScopedTasks(user, "mine");
}

export async function getTask(user: CurrentUser, id: string): Promise<TaskView | null> {
  if (!isUuid(id)) return null;
  const row = await prisma.task.findFirst({
    where: { id, ...taskWhere(user.actor) },
    include: taskInclude,
  });
  return row ? (await views([row]))[0]! : null;
}

const linked = (t: {
  id: string;
  number: number;
  title: string;
  status: { name: string; category: StatusCategory };
  project: { key: string };
}): LinkedTask => ({
  id: t.id,
  key: `${t.project.key}-${t.number}`,
  title: t.title,
  status: t.status.name,
  statusCategory: t.status.category,
});
const linkSelect = {
  id: true,
  number: true,
  title: true,
  status: { select: { name: true, category: true } },
  project: { select: { key: true } },
} as const;

/** Everything the task panel needs. Linked tasks are filtered by the viewer's access. */
export async function getTaskDetail(
  user: CurrentUser,
  id: string,
  opts: { includeDeleted?: boolean } = {},
): Promise<TaskDetail | null> {
  if (!isUuid(id)) return null;
  const visible = taskWhere(user.actor);
  const row = await prisma.task.findFirst({
    where: {
      id,
      ...visible,
      ...(opts.includeDeleted ? { deletedAt: undefined, purgedAt: null } : {}),
    },
    include: {
      ...taskInclude,
      checklist: { orderBy: { position: "asc" } },
      subtasks: {
        where: { deletedAt: null },
        orderBy: { number: "asc" },
        select: { ...linkSelect, isRequired: true },
      },
      blockedBy: { where: { blocking: visible }, select: { blocking: { select: linkSelect } } },
      blocking: { where: { blocked: visible }, select: { blocked: { select: linkSelect } } },
      relatedFrom: { where: { taskB: visible }, select: { taskB: { select: linkSelect } } },
      relatedTo: { where: { taskA: visible }, select: { taskA: { select: linkSelect } } },
      parent: { select: linkSelect },
      fieldValues: true,
    },
  });
  if (!row) return null;
  const ws = row.project.workspace;
  const [statuses, moves, fields, members, workspace, fav] = await Promise.all([
    workspaceStatuses(ws.id),
    prisma.statusMove.findMany({
      where: { fromStatusId: row.statusId },
      select: { toStatusId: true },
    }),
    prisma.customField.findMany({
      where: { workspaceId: ws.id, archivedAt: null },
      orderBy: { position: "asc" },
    }),
    prisma.workspaceMembership.findMany({
      where: { workspaceId: ws.id, user: { deactivatedAt: null } },
      include: { user: { select: { id: true, name: true } } },
    }),
    prisma.workspace.findUniqueOrThrow({ where: { id: ws.id }, select: { reviewRequired: true } }),
    prisma.favorite.findUnique({
      where: { userId_kind_targetId: { userId: user.id, kind: "TASK", targetId: row.id } },
    }),
  ]);
  // A paused task may only go back to where it came from (or be cancelled), §4.2.
  const allowed = new Set(moves.map((m) => m.toStatusId));
  if (row.status.category === "PAUSED" && row.previousStatusId) allowed.add(row.previousStatusId);
  const view = (await views([row as unknown as TaskRow]))[0]!;
  const res = {
    kind: "task" as const,
    orgId: row.orgId,
    projectId: row.projectId,
    assigneeIds: row.assignees.map((a) => a.userId),
    workspace: {
      kind: "workspace" as const,
      id: ws.id,
      orgId: row.orgId,
      visibility: ws.visibility,
    },
  };
  const tz = ws.timezone;
  const trackingOn = await trackingForTask(prisma, row.id);
  return {
    ...view,
    descriptionDoc: row.description,
    checklistItems: row.checklist.map((c) => ({ id: c.id, text: c.text, done: c.done })),
    subtaskList: row.subtasks.map((s) => ({ ...linked(s), isRequired: s.isRequired })),
    blockedBy: row.blockedBy.map((d) => linked(d.blocking)),
    blocking: row.blocking.map((d) => linked(d.blocked)),
    related: [
      ...row.relatedFrom.map((r) => linked(r.taskB)),
      ...row.relatedTo.map((r) => linked(r.taskA)),
    ],
    parent: row.parent ? linked(row.parent) : null,
    fields: fields.map((f) => ({
      id: f.id,
      name: f.name,
      type: f.type,
      options: (f.options as { id: string; label: string }[]) ?? [],
      value: row.fieldValues.find((v) => v.fieldId === f.id)?.value ?? null,
    })),
    moves: statuses.filter((s) => allowed.has(s.id)),
    statuses,
    members: members.map((m) => person(m.user)).sort((a, b) => a.name.localeCompare(b.name)),
    canEdit: can(user.actor, "task.edit", res),
    isManager:
      user.actor.memberships.get(ws.id) === "MANAGER" ||
      ((user.orgRole === "ADMIN" || user.orgRole === "SUPER_ADMIN") &&
        ws.visibility !== "RESTRICTED"),
    reviewRequired: workspace.reviewRequired,
    estimateBaselineMin: row.estimateBaselineMin,
    overrunReason: row.overrunReason,
    tracking: row.tracking,
    trackingOn,
    canTrack: trackingOn && can(user.actor, "task.trackTime", res),
    projectedFinish: await projectFinish(row, view.loggedMin * 60_000),
    blockedReason: row.blockedReason,
    recurrenceRule: row.recurrenceRule,
    recurrenceMode: row.recurrenceMode,
    dueHasTime: row.dueHasTime,
    dueTime:
      row.dueAt && row.dueHasTime
        ? new Intl.DateTimeFormat("en-GB", {
            timeZone: tz,
            hour: "2-digit",
            minute: "2-digit",
            hourCycle: "h23",
          }).format(row.dueAt)
        : null,
    deleted: !!row.deletedAt,
    favorite: !!fav,
  };
}

// ------------------------------------------------------------------ Trash

export async function listTrash(
  user: CurrentUser,
  now = Date.now(),
): Promise<
  Array<LinkedTask & { deletedAt: string; projectName: string; count: number; daysLeft: number }>
> {
  const where: Prisma.TaskWhereInput = {
    ...taskWhere(user.actor),
    deletedAt: { not: null },
    purgedAt: null,
  };
  const rows = await prisma.task.findMany({
    where,
    select: {
      ...linkSelect,
      deletedAt: true,
      deletedBatchId: true,
      parentId: true,
      project: { select: { key: true, name: true } },
    },
    orderBy: { deletedAt: "desc" },
    take: 1000,
  });
  // One row per batch: its root (the task whose parent is not in the same batch).
  const byBatch = new Map<string, typeof rows>();
  for (const r of rows)
    byBatch.set(r.deletedBatchId ?? r.id, [...(byBatch.get(r.deletedBatchId ?? r.id) ?? []), r]);
  return [...byBatch.values()].map((batch) => {
    const ids = new Set(batch.map((b) => b.id));
    const root = batch.find((b) => !b.parentId || !ids.has(b.parentId)) ?? batch[0]!;
    return {
      ...linked(root),
      deletedAt: root.deletedAt!.toISOString(),
      projectName: root.project.name,
      count: batch.length,
      daysLeft: Math.max(
        0,
        Math.ceil((root.deletedAt!.getTime() + 30 * 86_400_000 - now) / 86_400_000),
      ),
    };
  });
}

// ------------------------------------------------------------------ search

/**
 * Full-text search (§3.3) on title and description, plus "KEY-123" lookups. Ranked ids come
 * from the search index; the permission filter is applied in the query that loads them.
 */
export async function searchTasks(user: CurrentUser, q: string, limit = 8): Promise<TaskView[]> {
  const query = q.trim().slice(0, 200);
  const keyMatch = /^([A-Za-z][A-Za-z0-9]{1,5})-(\d+)$/.exec(query);
  if (keyMatch) {
    const rows = await prisma.task.findMany({
      where: {
        AND: [
          taskWhere(user.actor),
          { number: Number(keyMatch[2]), project: { key: keyMatch[1]!.toUpperCase() } },
        ],
      },
      include: taskInclude,
      take: limit,
    });
    return views(rows);
  }
  if (!query) {
    const rows = await prisma.task.findMany({
      where: { AND: [taskWhere(user.actor), { archivedAt: null }] },
      include: taskInclude,
      orderBy: { updatedAt: "desc" },
      take: limit,
    });
    return views(rows);
  }
  const terms = query
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .slice(0, 8)
    .map((t) => `${t.replace(/'/g, "")}:*`);
  if (!terms.length) return [];
  const tsq = terms.join(" & ");
  const ranked = await prisma.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM tasks
    WHERE org_id = ${user.orgId}::uuid AND deleted_at IS NULL AND search_vector @@ to_tsquery('simple', ${tsq})
    ORDER BY ts_rank(search_vector, to_tsquery('simple', ${tsq})) DESC, updated_at DESC
    LIMIT 200`;
  // Comments match too, but only ones this person may see (§7.2: private manager comments
  // never surface for assignees, whatever roles they hold).
  const commentHits = await prisma.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM comments
    WHERE org_id = ${user.orgId}::uuid AND deleted_at IS NULL AND search_vector @@ to_tsquery('simple', ${tsq})
    ORDER BY created_at DESC
    LIMIT 200`;
  if (commentHits.length) {
    const visible = await prisma.comment.findMany({
      where: { AND: [commentWhere(user.actor), { id: { in: commentHits.map((c) => c.id) } }] },
      select: { taskId: true },
    });
    for (const c of visible)
      if (!ranked.some((r) => r.id === c.taskId)) ranked.push({ id: c.taskId });
  }
  if (!ranked.length) return [];
  const rows = await prisma.task.findMany({
    where: { AND: [taskWhere(user.actor), { id: { in: ranked.map((r) => r.id) } }] },
    include: taskInclude,
  });
  const order = new Map(ranked.map((r, i) => [r.id, i]));
  return views(rows.sort((a, b) => order.get(a.id)! - order.get(b.id)!).slice(0, limit));
}

/** Workflows for every workspace that appears in a list of tasks. */
export async function workflowsFor(
  tasks: { workspaceId: string }[],
): Promise<Record<string, Workflow>> {
  const ids = [...new Set(tasks.map((t) => t.workspaceId))];
  const entries = await Promise.all(ids.map(async (id) => [id, await getWorkflow(id)] as const));
  return Object.fromEntries(entries);
}

/**
 * A page of tasks for the REST API (§10), newest change first, with the same access filter as
 * every screen. The cursor is the last row's (updatedAt, id).
 */
export async function listTasksPage(
  user: CurrentUser,
  f: {
    workspaceId?: string;
    projectId?: string;
    assigneeId?: string;
    statusCategory?: StatusCategory;
    updatedSince?: Date;
    cursor?: { at: Date; id: string };
    limit: number;
  },
): Promise<{
  tasks: (TaskView & {
    createdAt: string;
    updatedAt: string;
    completedAt: string | null;
    dueAt: string | null;
  })[];
  next: { at: Date; id: string } | null;
}> {
  const where: Prisma.TaskWhereInput = {
    AND: [
      taskWhere(user.actor),
      { archivedAt: null },
      f.projectId ? { projectId: f.projectId } : {},
      f.workspaceId ? { project: { workspaceId: f.workspaceId } } : {},
      f.assigneeId ? { assignees: { some: { userId: f.assigneeId } } } : {},
      f.statusCategory ? { status: { category: f.statusCategory } } : {},
      f.updatedSince ? { updatedAt: { gte: f.updatedSince } } : {},
      f.cursor
        ? {
            OR: [
              { updatedAt: { lt: f.cursor.at } },
              { updatedAt: f.cursor.at, id: { lt: f.cursor.id } },
            ],
          }
        : {},
    ],
  };
  const rows = await prisma.task.findMany({
    where,
    include: taskInclude,
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    take: f.limit + 1,
  });
  const page = rows.slice(0, f.limit);
  const last = page.at(-1);
  return {
    tasks: page.map((t) => ({
      ...toView(t),
      createdAt: t.createdAt.toISOString(),
      updatedAt: t.updatedAt.toISOString(),
      completedAt: t.completedAt?.toISOString() ?? null,
      dueAt: t.dueAt?.toISOString() ?? null,
    })),
    next: rows.length > f.limit && last ? { at: last.updatedAt, id: last.id } : null,
  };
}

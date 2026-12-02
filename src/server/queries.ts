/** Read queries for pages. Every query is filtered by the viewer's access (src/server/access.ts). */
import type { Prisma } from "@prisma/client";
import { localDate } from "@/lib/domain/timer";
import { initialsOf, type NavWorkspace, type Person, type TaskView } from "@/lib/types";
import { isUuid, projectWhere, taskWhere, workspaceWhere } from "./access";
import { prisma } from "./db";
import type { CurrentUser } from "./session";

const taskInclude = {
  status: true,
  project: { include: { workspace: { select: { name: true, timezone: true } } } },
  assignees: { include: { user: { select: { id: true, name: true } } } },
  timeEntries: { select: { startedAt: true, endedAt: true } },
  subtasks: { where: { deletedAt: null }, select: { status: { select: { category: true } } } },
} satisfies Prisma.TaskInclude;

type TaskRow = Prisma.TaskGetPayload<{ include: typeof taskInclude }>;

const person = (u: { id: string; name: string }): Person => ({
  id: u.id,
  name: u.name,
  initials: initialsOf(u.name),
});

function toView(t: TaskRow, now = Date.now()): TaskView {
  const loggedMs = t.timeEntries.reduce(
    (s, e) => s + ((e.endedAt?.getTime() ?? now) - e.startedAt.getTime()),
    0,
  );
  return {
    id: t.id,
    key: `${t.project.key}-${t.number}`,
    title: t.title,
    projectId: t.projectId,
    projectName: t.project.name,
    workspaceName: t.project.workspace.name,
    status: t.status.name,
    statusCategory: t.status.category,
    priority: t.priority,
    assignees: t.assignees
      .map((a) => person(a.user))
      .sort((a, b) =>
        a.id === t.accountableAssigneeId ? -1 : b.id === t.accountableAssigneeId ? 1 : 0,
      ),
    accountableId: t.accountableAssigneeId,
    reporterId: t.reporterId,
    due: t.dueAt ? localDate(t.dueAt, t.project.workspace.timezone) : null,
    estimateMin: t.estimateCurrentMin,
    loggedMin: Math.round(loggedMs / 60_000),
    labels: [],
    subtasks: {
      done: t.subtasks.filter((s) => s.status.category === "DONE").length,
      total: t.subtasks.length,
    },
    comments: 0,
    description: "",
  };
}

export async function getNav(
  user: CurrentUser,
): Promise<{ workspaces: NavWorkspace[]; shared: NavWorkspace["projects"] }> {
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
  return {
    workspaces: workspaces.map((w) => ({
      id: w.id,
      name: w.name,
      visibility: w.visibility,
      projects: w.projects,
    })),
    shared,
  };
}

export async function getProject(user: CurrentUser, id: string) {
  if (!isUuid(id)) return null;
  return prisma.project.findFirst({
    where: { id, ...projectWhere(user.actor) },
    include: { workspace: { select: { name: true } } },
  });
}

export async function listProjectTasks(user: CurrentUser, projectId: string): Promise<TaskView[]> {
  const rows = await prisma.task.findMany({
    where: { projectId, parentId: null, ...taskWhere(user.actor) },
    include: taskInclude,
    orderBy: { number: "asc" },
  });
  return rows.map((r) => toView(r));
}

export async function getTask(user: CurrentUser, id: string): Promise<TaskView | null> {
  if (!isUuid(id)) return null;
  const row = await prisma.task.findFirst({
    where: { id, ...taskWhere(user.actor) },
    include: taskInclude,
  });
  return row ? toView(row) : null;
}

export async function listMyTasks(user: CurrentUser): Promise<TaskView[]> {
  const rows = await prisma.task.findMany({
    where: {
      ...taskWhere(user.actor),
      assignees: { some: { userId: user.id } },
      status: { category: { notIn: ["DONE", "CANCELLED"] } },
    },
    include: taskInclude,
    orderBy: [{ dueAt: { sort: "asc", nulls: "last" } }, { number: "asc" }],
  });
  return rows.map((r) => toView(r));
}

/** Permission-filtered search for the command palette (full-text search arrives in phase 2). */
export async function searchTasks(user: CurrentUser, q: string, limit = 8): Promise<TaskView[]> {
  const query = q.trim();
  const match = /^([A-Za-z]+)-(\d+)$/.exec(query);
  const rows = await prisma.task.findMany({
    where: {
      ...taskWhere(user.actor),
      ...(query
        ? match
          ? {
              number: Number(match[2]),
              project: { ...projectWhere(user.actor), key: match[1]!.toUpperCase() },
            }
          : { title: { contains: query, mode: "insensitive" } }
        : {}),
    },
    include: taskInclude,
    orderBy: { updatedAt: "desc" },
    take: limit,
  });
  return rows.map((r) => toView(r));
}

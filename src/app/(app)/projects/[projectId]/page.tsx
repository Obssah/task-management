import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ProjectView, type Layout } from "@/components/tasks/project-view";
import { can } from "@/lib/auth/policy";
import { localDate } from "@/lib/domain/timer";
import { prisma } from "@/server/db";
import { isEnabled } from "@/server/flags";
import {
  getProject,
  getTaskDetail,
  BOARD_COLUMN,
  countProjectTasks,
  getWorkflow,
  listProjectTasks,
  PROJECT_PAGE,
  workspaceMembers,
  type SortKey,
  type TaskFilters,
} from "@/server/queries";
import { requireUser } from "@/server/session";
import { listViews, recordVisit } from "@/server/tasks/settings";

type SP = Record<string, string | string[] | undefined>;
type Props = { params: Promise<{ projectId: string }>; searchParams: Promise<SP> };

const all = (v: string | string[] | undefined) => (Array.isArray(v) ? v : v ? [v] : []);
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const LAYOUTS: Layout[] = ["table", "board", "list", "calendar", "timeline"];
const SORTS: SortKey[] = ["number", "due", "priority", "updated", "title"];

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const user = await requireUser();
  const project = await getProject(user, (await params).projectId);
  return { title: project?.name ?? "Not found" };
}

export default async function ProjectPage({ params, searchParams }: Props) {
  const { projectId } = await params;
  const sp = await searchParams;
  const user = await requireUser();
  const project = await getProject(user, projectId);
  if (!project) notFound();

  const layout = (LAYOUTS.includes(one(sp.view) as Layout) ? one(sp.view) : "table") as Layout;
  const sort = (SORTS.includes(one(sp.sort) as SortKey) ? one(sp.sort) : "number") as SortKey;
  const statusFilter = all(sp.status);
  const filters: TaskFilters = {
    q: one(sp.q),
    status: statusFilter,
    priority: all(sp.priority),
    assignee: all(sp.assignee),
    label: all(sp.label),
    // The board and timeline show finished work too; the table hides it unless asked.
    includeClosed:
      one(sp.closed) === "1" ||
      layout === "board" ||
      layout === "calendar" ||
      statusFilter.length > 0,
    includeArchived: one(sp.archived) === "1",
  };
  const taskId = one(sp.task);
  const ws = project.workspace;
  const resource = {
    kind: "task" as const,
    orgId: project.orgId,
    projectId: project.id,
    assigneeIds: [],
    workspace: {
      kind: "workspace" as const,
      id: ws.id,
      orgId: project.orgId,
      visibility: ws.visibility,
    },
  };

  // §12: big projects load a page at a time ("Show more" raises the limit in the URL).
  const limit = Math.min(
    5000,
    Math.max(PROJECT_PAGE, Math.round(Number(one(sp.limit)) / PROJECT_PAGE) * PROJECT_PAGE || 0),
  );
  const [tasks, counts, workflow, members, labels, views, selected, importsOn] = await Promise.all([
    listProjectTasks(
      user,
      projectId,
      filters,
      // The calendar shows tasks by due date, so its page is the earliest due first.
      layout === "calendar" ? "due" : sort,
      layout === "board" ? { perStatus: BOARD_COLUMN } : { limit },
    ),
    countProjectTasks(user, projectId, filters),
    getWorkflow(ws.id),
    workspaceMembers(ws.id),
    prisma.label.findMany({
      where: { workspaceId: ws.id },
      orderBy: { name: "asc" },
      select: { name: true },
    }),
    listViews(user, projectId),
    taskId ? getTaskDetail(user, taskId) : Promise.resolve(null),
    isEnabled(user.orgId, "imports", ws.id),
  ]);
  if (selected) await recordVisit(user, selected.id);

  return (
    <ProjectView
      projectId={projectId}
      workspaceId={ws.id}
      title={project.name}
      tasks={tasks}
      total={counts.total}
      byStatus={counts.byStatus}
      limit={limit}
      layout={layout}
      selected={selected && selected.projectId === projectId ? selected : null}
      today={localDate(new Date(), user.timezone)}
      canCreate={can(user.actor, "task.create", resource)}
      canImport={importsOn && can(user.actor, "task.create", resource)}
      canEdit={can(user.actor, "task.edit", resource)}
      isManager={
        user.actor.memberships.get(ws.id) === "MANAGER" ||
        ((user.orgRole === "ADMIN" || user.orgRole === "SUPER_ADMIN") &&
          ws.visibility !== "RESTRICTED")
      }
      workflow={workflow}
      members={members}
      labels={labels.map((l) => l.name)}
      views={views.map((v) => ({
        id: v.id,
        name: v.name,
        query: String((v.config as { query?: string }).query ?? ""),
        shared: v.shared,
        mine: v.ownerId === user.id,
      }))}
    />
  );
}

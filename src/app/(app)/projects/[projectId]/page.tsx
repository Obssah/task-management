import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ProjectView } from "@/components/tasks/project-view";
import { can } from "@/lib/auth/policy";
import { localDate } from "@/lib/domain/timer";
import { getProject, listProjectTasks } from "@/server/queries";
import { requireUser } from "@/server/session";

type Props = {
  params: Promise<{ projectId: string }>;
  searchParams: Promise<{ view?: string; task?: string }>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const user = await requireUser();
  const project = await getProject(user, (await params).projectId);
  return { title: project?.name ?? "Not found" };
}

export default async function ProjectPage({ params, searchParams }: Props) {
  const { projectId } = await params;
  const { view, task } = await searchParams;
  const user = await requireUser();
  const project = await getProject(user, projectId);
  if (!project) notFound();
  const tasks = await listProjectTasks(user, projectId);
  const canCreate = can(user.actor, "task.create", {
    kind: "task",
    orgId: project.orgId,
    projectId: project.id,
    assigneeIds: [],
    workspace: {
      kind: "workspace",
      id: project.workspaceId,
      orgId: project.orgId,
      visibility: "PUBLIC",
    },
  });
  return (
    <ProjectView
      projectId={projectId}
      title={project.name}
      tasks={tasks}
      view={view === "board" ? "board" : "table"}
      selected={task}
      today={localDate(new Date(), user.timezone)}
      canCreate={canCreate}
    />
  );
}

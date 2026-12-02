import { notFound } from "next/navigation";
import { ProjectView } from "@/components/tasks/project-view";
import { projectById } from "@/lib/sample/data";

export default async function ProjectPage({
  params,
  searchParams,
}: {
  params: Promise<{ projectId: string }>;
  searchParams: Promise<{ view?: string; task?: string }>;
}) {
  const { projectId } = await params;
  const { view, task } = await searchParams;
  const project = projectById(projectId);
  // Restricted and missing look identical to non-members (§2.2). Real check arrives in phase 1.
  if (!project) notFound();
  return (
    <ProjectView
      projectId={projectId}
      title={project.name}
      view={view === "board" ? "board" : "table"}
      selected={task}
    />
  );
}

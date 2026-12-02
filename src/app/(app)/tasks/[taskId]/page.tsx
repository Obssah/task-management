import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { TaskDetail } from "@/components/tasks/detail/task-detail";
import { getTaskDetail } from "@/server/queries";
import { requireUser } from "@/server/session";
import { recordVisit } from "@/server/tasks/settings";

type Props = { params: Promise<{ taskId: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const user = await requireUser();
  const task = await getTaskDetail(user, (await params).taskId, { includeDeleted: true });
  return { title: task ? `${task.key} ${task.title}` : "Not found" };
}

export default async function Page({ params }: Props) {
  const user = await requireUser();
  // Trashed tasks open too (with Restore), so links from Trash and history keep working.
  const task = await getTaskDetail(user, (await params).taskId, { includeDeleted: true });
  if (!task) notFound();
  if (!task.deleted) await recordVisit(user, task.id);
  return (
    <TaskDetail key={task.id} task={task} mode="page" closeHref={`/projects/${task.projectId}`} />
  );
}

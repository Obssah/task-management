import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { TaskDetail } from "@/components/tasks/task-detail";
import { getTask } from "@/server/queries";
import { requireUser } from "@/server/session";

type Props = { params: Promise<{ taskId: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const user = await requireUser();
  const task = await getTask(user, (await params).taskId);
  return { title: task ? `${task.key} ${task.title}` : "Not found" };
}

export default async function Page({ params }: Props) {
  const user = await requireUser();
  const task = await getTask(user, (await params).taskId);
  if (!task) notFound();
  return <TaskDetail task={task} mode="page" closeHref={`/projects/${task.projectId}`} />;
}

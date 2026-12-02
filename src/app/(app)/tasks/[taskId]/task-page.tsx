"use client";

import { useStore } from "@/components/app/store";
import { TaskDetail } from "@/components/tasks/task-detail";

export function TaskPage({ taskId }: { taskId: string }) {
  const { tasks } = useStore();
  const task = tasks.find((t) => t.id === taskId);
  if (!task) return null;
  return <TaskDetail task={task} mode="page" closeHref={`/projects/${task.projectId}`} />;
}

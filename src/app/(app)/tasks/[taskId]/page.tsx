import { notFound } from "next/navigation";
import { TaskPage } from "./task-page";
import { taskById } from "@/lib/sample/data";

export default async function Page({ params }: { params: Promise<{ taskId: string }> }) {
  const { taskId } = await params;
  if (!taskById(taskId)) notFound();
  return <TaskPage taskId={taskId} />;
}

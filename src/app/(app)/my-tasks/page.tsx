import type { Metadata } from "next";
import { localDate } from "@/lib/domain/timer";
import { listMyTasks } from "@/server/queries";
import { requireUser } from "@/server/session";
import { MyTasks } from "./my-tasks";

export const metadata: Metadata = { title: "My Tasks" };

export default async function Page({ searchParams }: { searchParams: Promise<{ task?: string }> }) {
  const { task } = await searchParams;
  const user = await requireUser();
  const tasks = await listMyTasks(user);
  return <MyTasks tasks={tasks} selected={task} today={localDate(new Date(), user.timezone)} />;
}

import type { Metadata } from "next";
import { MyTasks } from "./my-tasks";

export const metadata: Metadata = { title: "My Tasks" };

export default async function Page({ searchParams }: { searchParams: Promise<{ task?: string }> }) {
  const { task } = await searchParams;
  return <MyTasks selected={task} />;
}

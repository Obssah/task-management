import type { Metadata } from "next";
import { localDate } from "@/lib/domain/timer";
import { getTaskDetail, listScopedTasks, workflowsFor, type Scope } from "@/server/queries";
import { requireUser } from "@/server/session";
import { recordVisit } from "@/server/tasks/settings";
import { MyTasks } from "./my-tasks";

export const metadata: Metadata = { title: "My Tasks" };

const SCOPES: Scope[] = ["mine", "assigned-by-me", "overdue", "waiting"];

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ task?: string; scope?: string }>;
}) {
  const { task, scope: raw } = await searchParams;
  const scope = (SCOPES.includes(raw as Scope) ? raw : "mine") as Scope;
  const user = await requireUser();
  const [tasks, selected] = await Promise.all([
    listScopedTasks(user, scope),
    task ? getTaskDetail(user, task) : Promise.resolve(null),
  ]);
  if (selected) await recordVisit(user, selected.id);
  const workflows = await workflowsFor(tasks);
  return (
    <MyTasks
      tasks={tasks}
      scope={scope}
      selected={selected}
      today={localDate(new Date(), user.timezone)}
      workflows={workflows}
    />
  );
}

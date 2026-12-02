"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { StatusOption, TaskView, Workflow } from "@/lib/types";

const Ctx = createContext<Record<string, Workflow>>({});

export function WorkflowProvider({
  workflows,
  children,
}: {
  workflows: Record<string, Workflow>;
  children: ReactNode;
}) {
  return <Ctx.Provider value={workflows}>{children}</Ctx.Provider>;
}

/** Statuses a task may move to from its current one (§4.2). The server re-checks every move. */
export function useMoveTargets(
  task: Pick<TaskView, "workspaceId" | "statusId" | "statusCategory" | "previousStatusId">,
): StatusOption[] {
  const wf = useContext(Ctx)[task.workspaceId];
  if (!wf) return [];
  const ids = new Set(wf.moves[task.statusId] ?? []);
  if (task.statusCategory === "PAUSED" && task.previousStatusId) ids.add(task.previousStatusId);
  return wf.statuses.filter((s) => ids.has(s.id));
}

export function useStatuses(workspaceId: string): StatusOption[] {
  return useContext(Ctx)[workspaceId]?.statuses ?? [];
}

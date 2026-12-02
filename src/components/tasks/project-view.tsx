"use client";

import { FolderOpen, Kanban, Plus, Table2 } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { EmptyState, PageHeader } from "@/components/ui/misc";
import type { TaskView } from "@/lib/types";
import { cn } from "@/lib/utils";
import { TaskBoard } from "./task-board";
import { TaskDetail } from "./task-detail";
import { TaskTable } from "./task-table";

export function ProjectView({
  projectId,
  title,
  tasks,
  view,
  selected,
  today,
  canCreate,
}: {
  projectId: string;
  title: string;
  tasks: TaskView[];
  view: "table" | "board";
  selected?: string;
  today: string;
  canCreate: boolean;
}) {
  const base = `/projects/${projectId}${view === "board" ? "?view=board" : ""}`;
  const hrefFor = (id: string) => `${base}${base.includes("?") ? "&" : "?"}task=${id}`;
  const selectedTask = tasks.find((t) => t.id === selected);

  const tab = (v: "table" | "board", label: string, Icon: typeof Table2) => (
    <Link
      href={v === "board" ? `/projects/${projectId}?view=board` : `/projects/${projectId}`}
      aria-current={view === v ? "page" : undefined}
      className={cn(
        "text-fg-muted hover:bg-bg-hover inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-sm",
        view === v && "bg-bg-hover text-fg font-medium",
      )}
    >
      <Icon className="size-4" aria-hidden /> {label}
    </Link>
  );

  return (
    <div className="relative flex h-full min-h-0">
      <div className="flex min-w-0 flex-1 flex-col">
        <PageHeader
          title={title}
          meta={`${tasks.length} ${tasks.length === 1 ? "task" : "tasks"}`}
          actions={
            canCreate ? (
              <Button
                variant="primary"
                size="sm"
                disabled
                title="Creating tasks arrives in phase 2"
              >
                <Plus /> New task
              </Button>
            ) : undefined
          }
        />
        <div className="border-border flex h-10 items-center gap-1 border-b px-4 sm:px-6">
          {tab("table", "Table", Table2)}
          {tab("board", "Board", Kanban)}
        </div>
        <div className="min-h-0 flex-1 overflow-auto">
          {tasks.length === 0 ? (
            <EmptyState icon={<FolderOpen />} title="No tasks in this project yet." />
          ) : view === "board" ? (
            <TaskBoard tasks={tasks} hrefFor={hrefFor} />
          ) : (
            <TaskTable tasks={tasks} hrefFor={hrefFor} selectedId={selected} today={today} />
          )}
        </div>
      </div>
      {selectedTask && (
        <div className="border-border bg-bg shadow-float absolute inset-0 z-20 border-l sm:left-auto sm:w-[min(560px,90%)] xl:static xl:w-[480px] xl:shadow-none">
          <TaskDetail task={selectedTask} mode="panel" closeHref={base} />
        </div>
      )}
    </div>
  );
}

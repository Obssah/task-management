"use client";

import dynamic from "next/dynamic";
import { CircleCheck } from "lucide-react";
import Link from "next/link";
import { EmptyState, PageHeader } from "@/components/ui/misc";
import { TaskTable } from "@/components/tasks/task-table";
import { WorkflowProvider } from "@/components/tasks/workflow-context";
import type { TaskDetail as Detail, TaskView, Workflow } from "@/lib/types";
import { cn } from "@/lib/utils";

// The panel is only needed when a task is open: its own chunk, still server-rendered.
const TaskDetail = dynamic(() =>
  import("@/components/tasks/detail/task-detail").then((m) => m.TaskDetail),
);

type Scope = "mine" | "assigned-by-me" | "overdue" | "waiting";
const TABS: { id: Scope; label: string; empty: string }[] = [
  { id: "mine", label: "Assigned to me", empty: "Nothing assigned to you. Enjoy the quiet." },
  {
    id: "assigned-by-me",
    label: "Assigned by me",
    empty: "You haven’t assigned open work to anyone else.",
  },
  { id: "overdue", label: "Overdue", empty: "Nothing overdue." },
  {
    id: "waiting",
    label: "Waiting on others",
    empty: "None of your tasks are blocked or on hold.",
  },
];

function addDays(day: string, n: number) {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function MyTasks({
  tasks,
  scope,
  selected,
  today,
  workflows,
}: {
  tasks: TaskView[];
  scope: Scope;
  selected: Detail | null;
  today: string;
  workflows: Record<string, Workflow>;
}) {
  const weekEnd = addDays(today, 6);
  const groups =
    scope === "mine"
      ? [
          { title: "Overdue", test: (due: string | null) => !!due && due < today },
          { title: "Today", test: (due: string | null) => due === today },
          {
            title: "This week",
            test: (due: string | null) => !!due && due > today && due <= weekEnd,
          },
          { title: "Later", test: (due: string | null) => !due || due > weekEnd },
        ]
      : [{ title: "", test: () => true }];
  const base = scope === "mine" ? "/my-tasks" : `/my-tasks?scope=${scope}`;
  const hrefFor = (id: string) => `${base}${base.includes("?") ? "&" : "?"}task=${id}`;
  const tab = TABS.find((t) => t.id === scope)!;

  return (
    <WorkflowProvider workflows={workflows}>
      <div className="relative flex h-full min-h-0">
        <div className="min-w-0 flex-1 overflow-y-auto">
          <PageHeader title="My Tasks" meta={`${tasks.length} open`} />
          <nav
            aria-label="My Tasks views"
            className="border-border flex gap-1 overflow-x-auto border-b px-4 py-1.5 sm:px-6"
          >
            {TABS.map((t) => (
              <Link
                key={t.id}
                href={t.id === "mine" ? "/my-tasks" : `/my-tasks?scope=${t.id}`}
                aria-current={scope === t.id ? "page" : undefined}
                className={cn(
                  "text-fg-muted hover:bg-bg-hover inline-flex h-7 shrink-0 items-center rounded-md px-2 text-sm",
                  scope === t.id && "bg-bg-hover text-fg font-medium",
                )}
              >
                {t.label}
              </Link>
            ))}
          </nav>
          {tasks.length === 0 ? (
            <EmptyState icon={<CircleCheck />} title={tab.empty} />
          ) : (
            groups
              .map((g) => ({ ...g, items: tasks.filter((t) => g.test(t.due)) }))
              .filter((g) => g.items.length > 0)
              .map((g, i) => (
                <section key={g.title || "all"} aria-label={g.title || tab.label}>
                  {g.title && (
                    <h2 className="border-border bg-bg-subtle text-fg-muted flex h-9 items-center gap-2 border-b px-4 text-xs font-medium sm:px-6">
                      {g.title} <span className="text-fg-subtle tabular">{g.items.length}</span>
                    </h2>
                  )}
                  <TaskTable
                    tasks={g.items}
                    hrefFor={hrefFor}
                    selectedId={selected?.id}
                    today={today}
                    showHeader={i === 0}
                  />
                </section>
              ))
          )}
        </div>
        {selected && (
          <div className="border-border bg-bg shadow-float absolute inset-0 z-20 border-l sm:left-auto sm:w-[min(560px,90%)] xl:static xl:w-[480px] xl:shadow-none">
            <TaskDetail key={selected.id} task={selected} mode="panel" closeHref={base} />
          </div>
        )}
      </div>
    </WorkflowProvider>
  );
}

"use client";

import { CircleCheck } from "lucide-react";
import { EmptyState, PageHeader } from "@/components/ui/misc";
import { TaskDetail } from "@/components/tasks/task-detail";
import { TaskTable } from "@/components/tasks/task-table";
import type { TaskView } from "@/lib/types";

function addDays(day: string, n: number) {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function MyTasks({
  tasks,
  selected,
  today,
}: {
  tasks: TaskView[];
  selected?: string;
  today: string;
}) {
  const weekEnd = addDays(today, 6);
  const groups = [
    { title: "Overdue", test: (due: string | null) => !!due && due < today },
    { title: "Today", test: (due: string | null) => due === today },
    { title: "This week", test: (due: string | null) => !!due && due > today && due <= weekEnd },
    { title: "Later", test: (due: string | null) => !due || due > weekEnd },
  ];
  const hrefFor = (id: string) => `/my-tasks?task=${id}`;
  const selectedTask = tasks.find((t) => t.id === selected);

  return (
    <div className="relative flex h-full min-h-0">
      <div className="min-w-0 flex-1 overflow-y-auto">
        <PageHeader title="My Tasks" meta={`${tasks.length} open`} />
        {tasks.length === 0 ? (
          <EmptyState icon={<CircleCheck />} title="Nothing assigned to you. Enjoy the quiet." />
        ) : (
          groups
            .map((g) => ({ ...g, items: tasks.filter((t) => g.test(t.due)) }))
            .filter((g) => g.items.length > 0)
            .map((g, i) => (
              <section key={g.title} aria-label={g.title}>
                <h2 className="border-border bg-bg-subtle text-fg-muted flex h-9 items-center gap-2 border-b px-4 text-xs font-medium sm:px-6">
                  {g.title} <span className="text-fg-subtle tabular">{g.items.length}</span>
                </h2>
                <TaskTable
                  tasks={g.items}
                  hrefFor={hrefFor}
                  selectedId={selected}
                  today={today}
                  showHeader={i === 0}
                />
              </section>
            ))
        )}
      </div>
      {selectedTask && (
        <div className="border-border bg-bg shadow-float absolute inset-0 z-20 border-l sm:left-auto sm:w-[min(560px,90%)] xl:static xl:w-[480px] xl:shadow-none">
          <TaskDetail task={selectedTask} mode="panel" closeHref="/my-tasks" />
        </div>
      )}
    </div>
  );
}

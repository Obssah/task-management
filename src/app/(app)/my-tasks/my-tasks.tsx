"use client";

import { CircleCheck } from "lucide-react";
import { useStore } from "@/components/app/store";
import { EmptyState, PageHeader } from "@/components/ui/misc";
import { TaskDetail } from "@/components/tasks/task-detail";
import { TaskTable } from "@/components/tasks/task-table";
import { ME } from "@/lib/sample/data";

const GROUPS = [
  { title: "Overdue", test: (due: string | null) => !!due && due < "2026-12-02" },
  { title: "Today", test: (due: string | null) => due === "2026-12-02" },
  {
    title: "This week",
    test: (due: string | null) => !!due && due > "2026-12-02" && due <= "2026-12-08",
  },
  { title: "Later", test: (due: string | null) => !due || due > "2026-12-08" },
];

export function MyTasks({ selected }: { selected?: string }) {
  const { tasks } = useStore();
  const mine = tasks.filter(
    (t) => t.assigneeIds.includes(ME) && t.status !== "Done" && t.status !== "Cancelled",
  );
  const hrefFor = (id: string) => `/my-tasks?task=${id}`;
  const selectedTask = mine.find((t) => t.id === selected);

  return (
    <div className="relative flex h-full min-h-0">
      <div className="min-w-0 flex-1 overflow-y-auto">
        <PageHeader title="My Tasks" meta={`${mine.length} open`} />
        {mine.length === 0 ? (
          <EmptyState icon={<CircleCheck />} title="Nothing assigned to you. Enjoy the quiet." />
        ) : (
          GROUPS.map((g) => ({ ...g, items: mine.filter((t) => g.test(t.due)) }))
            .filter((g) => g.items.length > 0)
            .map((g, i) => {
              const items = g.items;
              return (
                <section key={g.title} aria-label={g.title}>
                  <h2 className="border-border bg-bg-subtle text-fg-muted flex h-9 items-center gap-2 border-b px-4 text-xs font-medium sm:px-6">
                    {g.title} <span className="text-fg-subtle tabular">{items.length}</span>
                  </h2>
                  <TaskTable
                    tasks={items}
                    hrefFor={hrefFor}
                    selectedId={selected}
                    showHeader={i === 0}
                  />
                </section>
              );
            })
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

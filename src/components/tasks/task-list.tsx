"use client";

import Link from "next/link";
import { useStore } from "@/components/app/store";
import { AvatarStack } from "@/components/ui/misc";
import { PriorityBadge, StatusIcon } from "@/components/ui/status";
import type { StatusOption, TaskView } from "@/lib/types";
import { formatShortDate } from "@/lib/utils";

/** List view (§3.3): compact, grouped by status. */
export function TaskList({
  tasks,
  statuses,
  hrefFor,
}: {
  tasks: TaskView[];
  statuses: StatusOption[];
  hrefFor: (id: string) => string;
}) {
  const { local } = useStore();
  const view = tasks.map(local);
  return (
    <div>
      {statuses.map((s) => {
        const items = view.filter((t) => t.statusId === s.id);
        if (!items.length) return null;
        return (
          <section key={s.id} aria-label={s.name}>
            <h2 className="border-border bg-bg-subtle text-fg-muted flex h-9 items-center gap-2 border-b px-4 text-xs font-medium sm:px-6">
              <StatusIcon status={s.name} category={s.category} /> {s.name}{" "}
              <span className="text-fg-subtle tabular">{items.length}</span>
            </h2>
            <ul>
              {items.map((t) => (
                <li key={t.id}>
                  <Link
                    href={hrefFor(t.id)}
                    scroll={false}
                    className="border-border hover:bg-bg-subtle flex min-h-10 items-center gap-3 border-b px-4 text-sm sm:px-6"
                  >
                    <span className="text-fg-subtle tabular shrink-0 text-xs">{t.key}</span>
                    <span className="min-w-0 flex-1 truncate">{t.title}</span>
                    <PriorityBadge priority={t.priority} showLabel={false} />
                    <span className="text-fg-muted tabular w-14 text-right text-xs">
                      {t.due ? formatShortDate(t.due) : ""}
                    </span>
                    <AvatarStack people={t.assignees} />
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

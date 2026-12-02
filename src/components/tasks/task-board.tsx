"use client";

import { MessageSquare } from "lucide-react";
import Link from "next/link";
import { useStore } from "@/components/app/store";
import { AvatarStack } from "@/components/ui/misc";
import { PriorityBadge, StatusIcon } from "@/components/ui/status";
import type { TaskView } from "@/lib/types";
import { formatDuration } from "@/lib/utils";
import { StatusMenu } from "./status-menu";

const COLUMNS = ["Backlog", "To do", "In progress", "In review", "Blocked", "On hold", "Done"];

/** Board: one swipeable column at a time on phones (snap scrolling). */
export function TaskBoard({
  tasks,
  hrefFor,
}: {
  tasks: TaskView[];
  hrefFor: (id: string) => string;
}) {
  const { local } = useStore();
  const view = tasks.map(local);
  return (
    <div
      className="flex h-full snap-x snap-mandatory gap-3 overflow-x-auto p-4 sm:px-6"
      aria-label="Board"
    >
      {COLUMNS.map((col) => {
        const items = view.filter((t) => t.status === col);
        return (
          <section
            key={col}
            aria-label={col}
            className="flex w-[85vw] max-w-72 shrink-0 snap-start flex-col sm:w-72"
          >
            <h2 className="flex h-8 items-center gap-2 px-1 text-sm font-medium">
              <StatusIcon status={col} />
              {col}
              <span className="text-fg-subtle tabular">{items.length}</span>
            </h2>
            <div className="bg-bg-subtle flex min-h-24 flex-col gap-2 rounded-md p-1.5">
              {items.length === 0 && <p className="text-fg-subtle px-2 py-3 text-sm">No tasks</p>}
              {items.map((t) => (
                <Link
                  key={t.id}
                  href={hrefFor(t.id)}
                  scroll={false}
                  className="border-border bg-bg-elevated hover:border-border-strong block rounded-md border p-2.5"
                >
                  <div className="flex items-start gap-1">
                    <span className="text-fg-subtle tabular text-xs">{t.key}</span>
                    <span className="ml-auto">
                      <StatusMenu task={t} compact />
                    </span>
                  </div>
                  <p className="mt-0.5 text-sm leading-5">{t.title}</p>
                  <div className="text-fg-subtle mt-2 flex items-center gap-2 text-xs">
                    <PriorityBadge priority={t.priority} showLabel={false} />
                    {t.estimateMin && (
                      <span className="tabular">
                        {formatDuration(t.loggedMin * 60_000)} /{" "}
                        {formatDuration(t.estimateMin * 60_000)}
                      </span>
                    )}
                    {t.comments > 0 && (
                      <span className="inline-flex items-center gap-0.5">
                        <MessageSquare className="size-3" aria-hidden />
                        {t.comments}
                      </span>
                    )}
                    <span className="ml-auto">
                      <AvatarStack people={t.assignees} />
                    </span>
                  </div>
                </Link>
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}

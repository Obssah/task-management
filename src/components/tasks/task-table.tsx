"use client";

import { MessageSquare } from "lucide-react";
import { useRouter } from "next/navigation";
import { useStore } from "@/components/app/store";
import { AvatarStack, Label } from "@/components/ui/misc";
import { PriorityBadge } from "@/components/ui/status";
import type { TaskView } from "@/lib/types";
import { cn, formatDuration, formatShortDate } from "@/lib/utils";
import { StatusMenu } from "./status-menu";

const COLS = "@3xl:grid-cols-[minmax(0,1fr)_120px_96px_96px_88px_92px]";
const isClosed = (t: TaskView) => t.statusCategory === "DONE" || t.statusCategory === "CANCELLED";

export function TaskTable({
  tasks,
  hrefFor,
  selectedId,
  today,
  showHeader = true,
}: {
  tasks: TaskView[];
  hrefFor: (id: string) => string;
  selectedId?: string;
  today: string;
  showHeader?: boolean;
}) {
  const router = useRouter();
  const { local } = useStore();
  return (
    <div role="table" aria-label="Tasks" className="@container min-w-0 text-sm">
      {showHeader && (
        <div
          role="row"
          className={cn(
            "border-border bg-bg text-fg-subtle sticky top-0 z-10 hidden h-9 items-center gap-3 border-b px-4 text-xs font-medium sm:px-6 @3xl:grid",
            COLS,
          )}
        >
          <span role="columnheader">Task</span>
          <span role="columnheader">Priority</span>
          <span role="columnheader">Assignees</span>
          <span role="columnheader">Due</span>
          <span role="columnheader" className="text-right">
            Logged
          </span>
          <span role="columnheader" className="text-right">
            Estimate
          </span>
        </div>
      )}
      {tasks.map((raw) => {
        const t = local(raw);
        const overdue = !!t.due && t.due < today && !isClosed(t);
        const href = hrefFor(t.id);
        return (
          <div
            role="row"
            key={t.id}
            tabIndex={0}
            onClick={() => router.push(href, { scroll: false })}
            onKeyDown={(e) => e.key === "Enter" && router.push(href, { scroll: false })}
            onMouseEnter={() => router.prefetch(href)}
            aria-selected={selectedId === t.id}
            className={cn(
              "border-border hover:bg-bg-subtle grid min-h-11 cursor-default grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 border-b px-4 py-1.5 sm:px-6",
              COLS,
              selectedId === t.id && "bg-accent-subtle hover:bg-accent-subtle",
            )}
          >
            <span role="cell" className="flex min-w-0 items-center gap-1">
              <StatusMenu task={t} compact />
              <span className="text-fg-subtle tabular shrink-0 text-xs">{t.key}</span>
              <span className={cn("truncate", isClosed(t) && "text-fg-subtle")}>{t.title}</span>
              {t.labels.slice(0, 1).map((l) => (
                <span key={l} className="hidden shrink-0 @4xl:inline">
                  <Label>{l}</Label>
                </span>
              ))}
              {t.comments > 0 && (
                <span className="text-fg-subtle ml-1 hidden shrink-0 items-center gap-0.5 text-xs @5xl:inline-flex">
                  <MessageSquare className="size-3" aria-hidden />
                  {t.comments}
                </span>
              )}
            </span>
            <span role="cell" className="hidden @3xl:block">
              <PriorityBadge priority={t.priority} />
            </span>
            <span role="cell">
              <AvatarStack people={t.assignees} />
            </span>
            <span
              role="cell"
              className={cn("tabular hidden @3xl:block", overdue ? "text-danger" : "text-fg-muted")}
            >
              {t.due ? formatShortDate(t.due) : "—"}
              {overdue && <span className="sr-only"> overdue</span>}
            </span>
            <span role="cell" className="text-fg-muted tabular hidden text-right @3xl:block">
              {formatDuration(t.loggedMin * 60_000)}
            </span>
            <span
              role="cell"
              className={cn(
                "tabular hidden text-right @3xl:block",
                t.estimateMin && t.loggedMin > t.estimateMin ? "text-danger" : "text-fg-muted",
              )}
            >
              {t.estimateMin ? formatDuration(t.estimateMin * 60_000) : "—"}
            </span>
          </div>
        );
      })}
    </div>
  );
}

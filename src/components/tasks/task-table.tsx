"use client";

import { Repeat } from "lucide-react";
import { useRouter } from "next/navigation";
import { useStore } from "@/components/app/store";
import { AvatarStack, Label } from "@/components/ui/misc";
import { PriorityBadge } from "@/components/ui/status";
import type { TaskView } from "@/lib/types";
import { cn, formatDuration, formatShortDate } from "@/lib/utils";
import { StatusMenu } from "./status-menu";

const isClosed = (t: TaskView) => t.statusCategory === "DONE" || t.statusCategory === "CANCELLED";

export function TaskTable({
  tasks,
  hrefFor,
  selectedId,
  today,
  showHeader = true,
  canEdit = true,
  selection,
  onToggle,
  onToggleAll,
}: {
  tasks: TaskView[];
  hrefFor: (id: string) => string;
  selectedId?: string;
  today: string;
  showHeader?: boolean;
  canEdit?: boolean;
  /** Bulk selection (§3.3). Omit to hide the checkboxes. */
  selection?: Set<string>;
  onToggle?: (id: string) => void;
  onToggleAll?: () => void;
}) {
  const router = useRouter();
  const { local } = useStore();
  const bulk = !!selection;
  const cols = bulk
    ? "@3xl:grid-cols-[28px_minmax(0,1fr)_104px_88px_72px] @5xl:grid-cols-[28px_minmax(0,1fr)_120px_96px_96px_88px_92px]"
    : "@3xl:grid-cols-[minmax(0,1fr)_104px_88px_72px] @5xl:grid-cols-[minmax(0,1fr)_120px_96px_96px_88px_92px]";
  const allOn = bulk && tasks.length > 0 && tasks.every((t) => selection.has(t.id));
  return (
    <div
      role="table"
      aria-label="Tasks"
      aria-rowcount={tasks.length}
      className="@container min-w-0 text-sm"
    >
      {showHeader && (
        <div
          role="row"
          className={cn(
            "border-border bg-bg text-fg-subtle sticky top-0 z-10 hidden h-9 items-center gap-3 border-b px-4 text-xs font-medium sm:px-6 @3xl:grid",
            cols,
          )}
        >
          {bulk && (
            <span role="columnheader">
              <input
                type="checkbox"
                aria-label="Select all tasks"
                checked={allOn}
                onChange={onToggleAll}
              />
            </span>
          )}
          <span role="columnheader">Task</span>
          <span role="columnheader">Priority</span>
          <span role="columnheader">Assignees</span>
          <span role="columnheader">Due</span>
          <span role="columnheader" className="hidden text-right @5xl:block">
            Logged
          </span>
          <span role="columnheader" className="hidden text-right @5xl:block">
            Estimate
          </span>
        </div>
      )}
      {tasks.map((raw) => {
        const t = local(raw);
        const overdue = !!t.due && t.due < today && !isClosed(t);
        const href = hrefFor(t.id);
        const checked = selection?.has(t.id) ?? false;
        return (
          <div
            role="row"
            key={t.id}
            data-task-row={t.id}
            tabIndex={0}
            onClick={() => router.push(href, { scroll: false })}
            onKeyDown={(e) => {
              if (e.target !== e.currentTarget) return;
              if (e.key === "Enter") router.push(href, { scroll: false });
              if (e.key === " " && bulk) {
                e.preventDefault();
                onToggle?.(t.id);
              }
            }}
            onMouseEnter={() => router.prefetch(href)}
            aria-selected={selectedId === t.id || checked}
            className={cn(
              "border-border hover:bg-bg-subtle grid min-h-11 cursor-default items-center gap-x-3 gap-y-1 border-b px-4 py-1.5 sm:px-6",
              bulk ? "grid-cols-[28px_minmax(0,1fr)_auto]" : "grid-cols-[minmax(0,1fr)_auto]",
              cols,
              (selectedId === t.id || checked) && "bg-accent-subtle hover:bg-accent-subtle",
            )}
          >
            {bulk && (
              <span role="cell" onClick={(e) => e.stopPropagation()}>
                <input
                  type="checkbox"
                  aria-label={`Select ${t.key}`}
                  checked={checked}
                  onChange={() => onToggle?.(t.id)}
                />
              </span>
            )}
            <span role="cell" className="flex min-w-0 items-center gap-1">
              <StatusMenu task={t} compact readOnly={!canEdit} />
              <span className="text-fg-subtle tabular shrink-0 text-xs">{t.key}</span>
              <span className={cn("truncate", isClosed(t) && "text-fg-subtle")}>{t.title}</span>
              {t.recurrence && (
                <Repeat
                  className="text-fg-subtle size-3.5 shrink-0"
                  aria-label={`Repeats: ${t.recurrence}`}
                />
              )}
              {t.subtasks.total > 0 && (
                <span className="text-fg-subtle tabular hidden shrink-0 text-xs @4xl:inline">
                  {t.subtasks.done}/{t.subtasks.total}
                </span>
              )}
              {t.labels.slice(0, 2).map((l) => (
                <span key={l} className="hidden shrink-0 @4xl:inline">
                  <Label>{l}</Label>
                </span>
              ))}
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
            <span role="cell" className="text-fg-muted tabular hidden text-right @5xl:block">
              {formatDuration(t.loggedMin * 60_000)}
            </span>
            <span
              role="cell"
              className={cn(
                "tabular hidden text-right @5xl:block",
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

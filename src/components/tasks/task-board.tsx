"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { toast } from "@/lib/toast";
import { useStore } from "@/components/app/store";
import { AvatarStack } from "@/components/ui/misc";
import { PriorityBadge, StatusIcon } from "@/components/ui/status";
import type { StatusOption, TaskView } from "@/lib/types";
import { cn, formatDuration } from "@/lib/utils";
import { StatusMenu } from "./status-menu";
import { useMove } from "./use-move";

const DRAG_TYPE = "application/x-task-id";

/**
 * Board (§3.3): one column per status. Cards drag between columns (native drag and drop, no
 * library); only allowed moves are accepted, and the status menu does the same by keyboard.
 * On phones it is one swipeable column at a time.
 */
export function TaskBoard({
  tasks,
  statuses,
  moves,
  hrefFor,
  canEdit,
  isManager,
  counts,
  allHref,
}: {
  tasks: TaskView[];
  /** Server totals per status; a column with more than it shows links to the full list. */
  counts?: Record<string, number>;
  allHref?: (status: string) => string;
  statuses: StatusOption[];
  moves: Record<string, string[]>;
  hrefFor: (id: string) => string;
  canEdit: boolean;
  isManager: boolean;
}) {
  const { local } = useStore();
  const { move, dialog } = useMove({ isManager });
  const [dragging, setDragging] = useState<TaskView | null>(null);
  // Marks the board interactive once hydrated (drag handlers attached); used by tests.
  const [ready, setReady] = useState(false);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time hydration flag
  useEffect(() => setReady(true), []);
  const view = tasks.map(local);
  const columns = statuses.filter(
    (s) => s.category !== "CANCELLED" || view.some((t) => t.statusId === s.id),
  );
  const canDrop = (t: TaskView, to: StatusOption) =>
    t.statusId !== to.id &&
    ((moves[t.statusId] ?? []).includes(to.id) ||
      (t.statusCategory === "PAUSED" && t.previousStatusId === to.id));

  return (
    <div
      className="flex h-full snap-x snap-mandatory gap-3 overflow-x-auto p-4 sm:px-6"
      aria-label="Board"
      data-ready={ready}
    >
      {columns.map((col) => {
        const items = view.filter((t) => t.statusId === col.id);
        const hidden = Math.max(
          0,
          (counts?.[col.id] ?? 0) - tasks.filter((t) => t.statusId === col.id).length,
        );
        const allowed = dragging ? canDrop(dragging, col) : false;
        return (
          <section
            key={col.id}
            aria-label={col.name}
            className="flex w-[85vw] max-w-72 shrink-0 snap-start flex-col sm:w-72"
            // Always accept the drop and check the rules on drop: waiting for React state here
            // would ignore fast drags that arrive before the re-render.
            onDragOver={(e) => {
              if (e.dataTransfer.types.includes(DRAG_TYPE)) e.preventDefault();
            }}
            onDrop={(e) => {
              e.preventDefault();
              const id = e.dataTransfer.getData(DRAG_TYPE);
              const t = view.find((x) => x.id === id) ?? dragging;
              setDragging(null);
              if (!t || t.statusId === col.id) return;
              if (!canDrop(t, col))
                return void toast.error(
                  `Moving from “${t.status}” to “${col.name}” isn’t allowed in this workspace.`,
                );
              move(t, col);
            }}
          >
            <h2 className="flex h-8 items-center gap-2 px-1 text-sm font-medium">
              <StatusIcon status={col.name} category={col.category} />
              {col.name}
              <span className="text-fg-subtle tabular">
                {(items.length + hidden).toLocaleString()}
              </span>
            </h2>
            <div
              className={cn(
                "bg-bg-subtle flex min-h-24 flex-1 flex-col gap-2 rounded-md p-1.5 transition-colors",
                dragging && allowed && "outline-accent outline-2 outline-dashed",
                dragging && !allowed && dragging.statusId !== col.id && "opacity-60",
              )}
            >
              {items.length === 0 && <p className="text-fg-subtle px-2 py-3 text-sm">No tasks</p>}
              {items.map((t) => (
                <Link
                  key={t.id}
                  data-task-row={t.id}
                  href={hrefFor(t.id)}
                  scroll={false}
                  draggable={canEdit}
                  onDragStart={(e) => {
                    e.dataTransfer.effectAllowed = "move";
                    e.dataTransfer.setData(DRAG_TYPE, t.id);
                    e.dataTransfer.setData("text/plain", t.key);
                    setDragging(t);
                  }}
                  onDragEnd={() => setDragging(null)}
                  aria-roledescription={canEdit ? "Draggable task card" : undefined}
                  className={cn(
                    "border-border bg-bg-elevated hover:border-border-strong block rounded-md border p-2.5",
                    dragging?.id === t.id && "opacity-50",
                  )}
                >
                  <div className="flex items-start gap-1">
                    <span className="text-fg-subtle tabular text-xs">{t.key}</span>
                    <span className="ml-auto">
                      <StatusMenu task={t} compact readOnly={!canEdit} isManager={isManager} />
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
                    {t.subtasks.total > 0 && (
                      <span className="tabular">
                        {t.subtasks.done}/{t.subtasks.total}
                      </span>
                    )}
                    <span className="ml-auto">
                      <AvatarStack people={t.assignees} />
                    </span>
                  </div>
                </Link>
              ))}
              {hidden > 0 && allHref && (
                <Link
                  href={allHref(col.name)}
                  className="text-fg-muted hover:text-fg hover:bg-bg-hover rounded-md px-2 py-1.5 text-center text-sm"
                >
                  Show all {(items.length + hidden).toLocaleString()} in the table
                </Link>
              )}
            </div>
          </section>
        );
      })}
      {dialog}
    </div>
  );
}

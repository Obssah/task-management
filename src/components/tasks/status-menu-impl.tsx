"use client";

import * as M from "@radix-ui/react-dropdown-menu";
import { ChevronDown } from "lucide-react";
import { useStore } from "@/components/app/store";
import { StatusBadge, StatusIcon } from "@/components/ui/status";
import { DEFAULT_MOVES } from "@/lib/domain/workflow";
import type { TaskView } from "@/lib/types";

/** Radix menu, loaded on first click (see ./status-menu.tsx). */
export default function StatusMenuImpl({
  task,
  compact = false,
}: {
  task: TaskView;
  compact?: boolean;
}) {
  const { setStatus } = useStore();
  const targets = (DEFAULT_MOVES as Record<string, readonly string[]>)[task.status] ?? [];
  return (
    <M.Root defaultOpen>
      <M.Trigger
        className="hover:bg-bg-hover data-[state=open]:bg-bg-hover inline-flex h-7 items-center gap-1 rounded-md px-1.5"
        aria-label={`Status: ${task.status}. Change status`}
        onClick={(e) => e.stopPropagation()}
      >
        {compact ? (
          <StatusIcon status={task.status} category={task.statusCategory} />
        ) : (
          <StatusBadge status={task.status} category={task.statusCategory} />
        )}
        {!compact && <ChevronDown className="text-fg-subtle size-3.5" aria-hidden />}
      </M.Trigger>
      <M.Portal>
        <M.Content
          align="start"
          sideOffset={4}
          className="border-border bg-bg-elevated shadow-float z-50 min-w-44 rounded-md border p-1"
          onClick={(e) => e.stopPropagation()}
        >
          <M.Label className="text-fg-subtle px-2 py-1 text-xs">Move to</M.Label>
          {targets.length === 0 && (
            <p className="text-fg-muted px-2 py-1.5 text-sm">No moves available</p>
          )}
          {targets.map((s) => (
            <M.Item
              key={s}
              onSelect={() => setStatus(task, s)}
              className="data-[highlighted]:bg-bg-hover flex h-8 cursor-default items-center rounded px-2 text-sm outline-none"
            >
              <StatusBadge status={s} />
            </M.Item>
          ))}
        </M.Content>
      </M.Portal>
    </M.Root>
  );
}

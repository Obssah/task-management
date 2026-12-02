"use client";

import { ChevronDown } from "lucide-react";
import dynamic from "next/dynamic";
import { useState } from "react";
import { StatusBadge, StatusIcon } from "@/components/ui/status";
import type { TaskView } from "@/lib/types";

const StatusMenuImpl = dynamic(() => import("./status-menu-impl"), {
  ssr: false,
  loading: () => null,
});

/**
 * Status control. Offers only the moves the workflow allows (§4.2); the server re-checks
 * every move. The menu code loads on first click, keeping it off the first screen (§12).
 */
export function StatusMenu({
  task,
  compact = false,
  isManager,
  readOnly,
}: {
  task: TaskView;
  compact?: boolean;
  isManager?: boolean;
  readOnly?: boolean;
}) {
  const [loaded, setLoaded] = useState(false);
  if (readOnly) {
    return compact ? (
      <span className="inline-flex h-7 items-center px-1.5" title={task.status}>
        <StatusIcon status={task.status} category={task.statusCategory} />
        <span className="sr-only">Status: {task.status}</span>
      </span>
    ) : (
      <StatusBadge status={task.status} category={task.statusCategory} />
    );
  }
  if (loaded) return <StatusMenuImpl task={task} compact={compact} isManager={isManager} />;
  return (
    <button
      type="button"
      aria-haspopup="menu"
      aria-label={`Status: ${task.status}. Change status`}
      className="hover:bg-bg-hover inline-flex h-7 items-center gap-1 rounded-md px-1.5"
      onClick={(e) => {
        e.stopPropagation();
        setLoaded(true);
      }}
    >
      {compact ? (
        <StatusIcon status={task.status} category={task.statusCategory} />
      ) : (
        <StatusBadge status={task.status} category={task.statusCategory} />
      )}
      {!compact && <ChevronDown className="text-fg-subtle size-3.5" aria-hidden />}
    </button>
  );
}

import {
  ArrowDown,
  ArrowUp,
  Circle,
  CircleCheck,
  CircleDashed,
  CircleDot,
  CirclePause,
  CircleX,
  Eye,
  Minus,
  OctagonAlert,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import type { DefaultStatus, StatusCategory } from "@/lib/domain/workflow";
import type { Priority } from "@/lib/types";
import { cn } from "@/lib/utils";

/** Status and priority are never colour alone: always icon + label (SPEC.md UI/UX). */
export const STATUS_META: Record<DefaultStatus, { icon: LucideIcon; tone: string }> = {
  Backlog: { icon: CircleDashed, tone: "text-fg-subtle" },
  "To do": { icon: Circle, tone: "text-fg-muted" },
  "In progress": { icon: CircleDot, tone: "text-info" },
  "In review": { icon: Eye, tone: "text-accent-text" },
  Blocked: { icon: OctagonAlert, tone: "text-danger" },
  "On hold": { icon: CirclePause, tone: "text-warning" },
  Done: { icon: CircleCheck, tone: "text-success" },
  Cancelled: { icon: CircleX, tone: "text-fg-subtle" },
};

export const PRIORITY_META: Record<Priority, { icon: LucideIcon; label: string; tone: string }> = {
  URGENT: { icon: TriangleAlert, label: "Urgent", tone: "text-danger" },
  HIGH: { icon: ArrowUp, label: "High", tone: "text-warning" },
  MEDIUM: { icon: Minus, label: "Medium", tone: "text-fg-muted" },
  LOW: { icon: ArrowDown, label: "Low", tone: "text-fg-subtle" },
};

const CATEGORY_FALLBACK: Record<StatusCategory, DefaultStatus> = {
  NOT_STARTED: "To do",
  ACTIVE: "In progress",
  REVIEW: "In review",
  PAUSED: "On hold",
  DONE: "Done",
  CANCELLED: "Cancelled",
};

/** Custom status names (renamed by a workspace) fall back to their category's icon. */
function metaFor(status: string, category?: StatusCategory) {
  return (
    STATUS_META[status as DefaultStatus] ??
    STATUS_META[CATEGORY_FALLBACK[category ?? "NOT_STARTED"]]
  );
}

export function StatusIcon({
  status,
  category,
  className,
}: {
  status: string;
  category?: StatusCategory;
  className?: string;
}) {
  const { icon: Icon, tone } = metaFor(status, category);
  return <Icon aria-hidden className={cn("size-4 shrink-0", tone, className)} />;
}

export function StatusBadge({
  status,
  category,
  className,
}: {
  status: string;
  category?: StatusCategory;
  className?: string;
}) {
  return (
    <span className={cn("text-fg inline-flex items-center gap-1.5 text-sm", className)}>
      <StatusIcon status={status} category={category} />
      {status}
    </span>
  );
}

export function PriorityBadge({
  priority,
  showLabel = true,
  className,
}: {
  priority: Priority;
  showLabel?: boolean;
  className?: string;
}) {
  const { icon: Icon, label, tone } = PRIORITY_META[priority];
  return (
    <span
      className={cn("text-fg-muted inline-flex items-center gap-1.5 text-sm", className)}
      title={label}
    >
      <Icon aria-hidden className={cn("size-4 shrink-0", tone)} />
      {showLabel ? label : <span className="sr-only">{label}</span>}
    </span>
  );
}

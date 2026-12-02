import { cn, formatDuration } from "@/lib/utils";
import type { TaskView } from "@/lib/types";

/** §5.5: estimated, logged, remaining, % used. Over estimate: remaining is negative and red. */
export function TimeSummary({
  task,
  extraMs = 0,
}: {
  task: Pick<TaskView, "estimateMin" | "loggedMin">;
  extraMs?: number;
}) {
  const logged = task.loggedMin * 60_000 + extraMs;
  if (task.estimateMin == null) {
    return (
      <p className="text-fg-muted text-sm">No estimate yet. Logged {formatDuration(logged)}.</p>
    );
  }
  const est = task.estimateMin * 60_000;
  const pct = Math.round((logged / est) * 100);
  const over = pct > 100;
  const warn = pct >= 80;
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-3 gap-2 text-sm">
        <div>
          <p className="text-fg-subtle text-xs">Estimated</p>
          <p className="tabular">{formatDuration(est)}</p>
        </div>
        <div>
          <p className="text-fg-subtle text-xs">Logged</p>
          <p className="tabular">{formatDuration(logged)}</p>
        </div>
        <div>
          <p className="text-fg-subtle text-xs">Remaining</p>
          <p className={cn("tabular", over && "text-danger font-medium")}>
            {formatDuration(est - logged)}
          </p>
        </div>
      </div>
      <div
        className="bg-bg-muted h-1.5 overflow-hidden rounded-full"
        role="progressbar"
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label="Estimate used"
      >
        <div
          className={cn(
            "h-full rounded-full",
            over ? "bg-danger" : warn ? "bg-warning" : "bg-accent",
          )}
          style={{ width: `${Math.min(pct, 100)}%` }}
        />
      </div>
      <p className={cn("tabular text-xs", over ? "text-danger" : "text-fg-subtle")}>
        {pct}% of estimate used{over ? ". An overrun reason is needed before review." : ""}
      </p>
    </div>
  );
}

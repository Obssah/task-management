"use client";

/**
 * The lower half of a task's Time section (SPEC.md §5.5, §5.6): who logged what, corrections
 * with a reason, the estimate lock and history, and the task's tracking override. Loaded only
 * when the user opens "Show entries and history" (§12 JS budget); the at-a-glance figures
 * (projected finish, tracking on) arrive with the task, and Log time sits in the Time header.
 */
import { Lock, LockOpen, Pencil, Trash2 } from "lucide-react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { toast } from "@/lib/toast";
import { editEntryAction, setTaskTrackingAction } from "@/app/actions/time";
import { updateTaskAction } from "@/app/actions/tasks";
import { TASK_EVENT } from "@/components/app/live";
import { Button } from "@/components/ui/button";
import { cn, formatDuration } from "@/lib/utils";
import type { TaskTimeView } from "@/server/time/entries";

type Entry = TaskTimeView["entries"][number];

const EntryDialog = dynamic(() => import("./time-dialogs").then((m) => m.EntryDialog), {
  ssr: false,
});
const RemoveDialog = dynamic(() => import("./time-dialogs").then((m) => m.RemoveDialog), {
  ssr: false,
});

const fmtDay = (iso: string) =>
  new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short" }).format(
    new Date(iso),
  );
const fmtTime = (iso: string) =>
  new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", hour12: false }).format(
    new Date(iso),
  );

export function TimePanel({
  taskId,
  version,
  isManager,
  tracking,
  readOnly,
  refreshKey,
}: {
  taskId: string;
  version: number;
  isManager: boolean;
  tracking: "REQUIRED" | "NOT_REQUIRED" | null;
  readOnly: boolean;
  refreshKey: number;
}) {
  const router = useRouter();
  const [view, setView] = useState<TaskTimeView | null>(null);
  const [editing, setEditing] = useState<Entry | null>(null);
  const [removing, setRemoving] = useState<Entry | null>(null);
  const [showAll, setShowAll] = useState(false);

  const load = useCallback(() => {
    void fetch(`/api/tasks/${taskId}/time`, { cache: "no-store", credentials: "same-origin" })
      .then((r) => (r.ok ? (r.json() as Promise<TaskTimeView>) : null))
      .then((v) => v && setView(v))
      .catch(() => {});
  }, [taskId]);

  useEffect(() => {
    load();
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ action?: string; entityId?: string }>).detail;
      if (d?.action?.startsWith("timer.") || d?.action?.startsWith("time.")) load();
    };
    window.addEventListener(TASK_EVENT, on);
    return () => window.removeEventListener(TASK_EVENT, on);
  }, [load, version, refreshKey]);

  const changed = () => {
    load();
    router.refresh();
  };

  if (!view) return <div className="min-h-16" aria-busy="true" />;

  const entries = showAll ? view.entries : view.entries.slice(0, 5);

  return (
    <div className="mt-4 space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {view.canLockEstimate && view.estimateMin !== null && (
          <Button
            size="sm"
            variant="ghost"
            onClick={async () => {
              const r = await updateTaskAction(taskId, version, {
                estimateLocked: !view.estimateLocked,
              });
              if (!r.ok) return void toast.error(r.error);
              toast(view.estimateLocked ? "Estimate unlocked." : "Estimate locked.");
              changed();
            }}
          >
            {view.estimateLocked ? <LockOpen /> : <Lock />}
            {view.estimateLocked ? "Unlock estimate" : "Lock estimate"}
          </Button>
        )}
        {!view.canLockEstimate && view.estimateLocked && (
          <span className="text-fg-subtle inline-flex items-center gap-1 text-xs">
            <Lock className="size-3.5" aria-hidden /> Estimate locked by a manager
          </span>
        )}
        {isManager && !readOnly && (
          <label className="text-fg-muted ml-auto flex items-center gap-2 text-xs">
            Time tracking
            <select
              className="border-border bg-bg rounded-md border px-2 py-1 text-xs"
              value={tracking ?? "INHERIT"}
              onChange={async (e) => {
                const r = await setTaskTrackingAction(taskId, e.target.value);
                if (!r.ok) return void toast.error(r.error);
                toast("Tracking setting saved.");
                changed();
              }}
            >
              <option value="INHERIT">Follow workspace and people</option>
              <option value="REQUIRED">Required on this task</option>
              <option value="NOT_REQUIRED">Not required on this task</option>
            </select>
          </label>
        )}
      </div>
      {view.entries.length > 0 && (
        <div>
          <h4 className="text-fg-subtle mb-1 text-xs font-medium">Entries</h4>
          <ul className="divide-border divide-y text-sm">
            {entries.map((e) => (
              <li key={e.id} className="group flex items-center gap-2 py-1.5">
                <span className="w-28 shrink-0 truncate">{e.person}</span>
                <span className="text-fg-muted tabular w-40 shrink-0 text-xs">
                  {fmtDay(e.start)} · {fmtTime(e.start)}–{e.end ? fmtTime(e.end) : "now"}
                </span>
                <span
                  className={cn("tabular w-16 shrink-0", e.state === "REJECTED" && "line-through")}
                >
                  {e.minutes < 1 ? "<1m" : formatDuration(e.minutes * 60_000)}
                </span>
                <span className="text-fg-subtle min-w-0 flex-1 truncate text-xs">
                  {e.state === "PENDING"
                    ? "Waiting for approval"
                    : e.state === "REJECTED"
                      ? "Declined"
                      : e.source === "MANUAL"
                        ? (e.note ?? "Added by hand")
                        : (e.note ?? "")}
                </span>
                {e.canEdit && e.state !== "REJECTED" && (
                  <span className="flex opacity-0 group-focus-within:opacity-100 group-hover:opacity-100">
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label={`Edit entry from ${fmtTime(e.start)}`}
                      onClick={() => setEditing(e)}
                    >
                      <Pencil className="!size-3.5" />
                    </Button>
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label={`Remove entry from ${fmtTime(e.start)}`}
                      onClick={() => setRemoving(e)}
                    >
                      <Trash2 className="!size-3.5" />
                    </Button>
                  </span>
                )}
              </li>
            ))}
          </ul>
          {view.entries.length > 5 && (
            <Button size="sm" variant="ghost" onClick={() => setShowAll((s) => !s)}>
              {showAll ? "Show fewer" : `Show all ${view.entries.length}`}
            </Button>
          )}
        </div>
      )}

      {view.history.length > 0 && (
        <details className="text-sm">
          <summary className="text-fg-subtle cursor-pointer text-xs font-medium">
            Estimate history ({view.history.length})
          </summary>
          <ul className="mt-1 space-y-1">
            {view.history.map((h) => (
              <li key={h.at} className="text-fg-muted text-xs">
                {fmtDay(h.at)}: {h.fromMin ? formatDuration(h.fromMin * 60_000) : "none"} →{" "}
                {h.toMin ? formatDuration(h.toMin * 60_000) : "none"} by {h.by}
              </li>
            ))}
          </ul>
        </details>
      )}

      {editing && (
        <EntryDialog
          open={!!editing}
          onClose={() => setEditing(null)}
          title={editing?.needsReason ? `Correct ${editing.person}’s entry` : "Edit entry"}
          entry={editing}
          needsReason={!!editing?.needsReason}
          submit={async (v) => {
            if (!editing) return null;
            const r = await editEntryAction(editing.id, v);
            if (!r.ok) return r.error;
            toast(editing.needsReason ? "Correction saved." : "Entry updated.");
            changed();
            return null;
          }}
        />
      )}
      <RemoveDialog entry={removing} onClose={() => setRemoving(null)} onDone={changed} />
    </div>
  );
}

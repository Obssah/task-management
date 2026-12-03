"use client";

import { Trash2, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { toast } from "@/lib/toast";
import {
  moveTaskAction,
  restoreTaskAction,
  setAssigneesAction,
  trashTaskAction,
  updateTaskAction,
} from "@/app/actions/tasks";
import { Button } from "@/components/ui/button";
import type { Person, StatusOption, TaskView } from "@/lib/types";

const sel = "h-7 rounded-md border border-border-strong bg-bg-elevated px-1.5 text-sm text-fg";

/**
 * Bulk edit (§3.3). Each task is changed through the same rules as a single edit; tasks a rule
 * refuses are reported by key and left unchanged.
 */
export function BulkBar({
  tasks,
  statuses,
  members,
  onClear,
}: {
  tasks: TaskView[];
  statuses: StatusOption[];
  members: Person[];
  onClear: () => void;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const apply = (
    label: string,
    fn: (t: TaskView) => Promise<{ ok: boolean; error?: string }>,
    undo?: (t: TaskView) => Promise<unknown>,
  ) =>
    start(async () => {
      const results = await Promise.all(tasks.map(async (t) => ({ t, r: await fn(t) })));
      const failed = results.filter((x) => !x.r.ok);
      const done = results.filter((x) => x.r.ok);
      router.refresh();
      if (done.length) {
        toast(
          `${label}: ${done.length} task${done.length === 1 ? "" : "s"}`,
          undo
            ? {
                action: {
                  label: "Undo",
                  onClick: () =>
                    void Promise.all(done.map((d) => undo(d.t))).then(() => router.refresh()),
                },
              }
            : undefined,
        );
      }
      if (failed.length)
        toast.error(
          `${failed.length} not changed: ${failed.map((f) => `${f.t.key} (${f.r.error})`).join("; ")}`.slice(
            0,
            400,
          ),
        );
      onClear();
    });

  return (
    <div
      role="toolbar"
      aria-label="Bulk actions"
      className="border-border bg-accent-subtle flex flex-wrap items-center gap-2 border-b px-4 py-1.5 text-sm sm:px-6"
    >
      <span className="tabular font-medium">{tasks.length} selected</span>
      <select
        aria-label="Move selected to status"
        className={sel}
        value=""
        disabled={pending}
        onChange={(e) => {
          const to = statuses.find((s) => s.id === e.target.value);
          if (to) apply(`Moved to ${to.name}`, (t) => moveTaskAction(t.id, t.version, to.id));
        }}
      >
        <option value="">Status…</option>
        {statuses.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </select>
      <select
        aria-label="Set priority of selected"
        className={sel}
        value=""
        disabled={pending}
        onChange={(e) => {
          const p = e.target.value as TaskView["priority"];
          if (p)
            apply(
              "Priority changed",
              (t) => updateTaskAction(t.id, t.version, { priority: p }),
              (t) => updateTaskAction(t.id, t.version + 1, { priority: t.priority }),
            );
        }}
      >
        <option value="">Priority…</option>
        <option value="URGENT">Urgent</option>
        <option value="HIGH">High</option>
        <option value="MEDIUM">Medium</option>
        <option value="LOW">Low</option>
      </select>
      <select
        aria-label="Assign selected to"
        className={sel}
        value=""
        disabled={pending}
        onChange={(e) => {
          const id = e.target.value;
          if (id)
            apply("Assigned", (t) =>
              setAssigneesAction(
                t.id,
                t.version,
                id === "none" ? [] : [id],
                id === "none" ? null : id,
              ),
            );
        }}
      >
        <option value="">Assignee…</option>
        <option value="none">Unassigned</option>
        {members.map((m) => (
          <option key={m.id} value={m.id}>
            {m.name}
          </option>
        ))}
      </select>
      <Button
        size="sm"
        variant="ghost"
        disabled={pending}
        onClick={() =>
          apply(
            "Moved to Trash",
            (t) => trashTaskAction(t.id),
            (t) => restoreTaskAction(t.id),
          )
        }
      >
        <Trash2 /> Move to Trash
      </Button>
      <Button
        size="sm"
        variant="ghost"
        className="ml-auto"
        onClick={onClear}
        aria-label="Clear selection"
      >
        <X /> Clear
      </Button>
    </div>
  );
}

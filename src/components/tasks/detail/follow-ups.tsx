"use client";

/** Follow-ups on the task panel (SPEC.md §7.3). */
import { BellRing, X } from "lucide-react";
import { useState } from "react";
import { toast } from "@/lib/toast";
import {
  cancelFollowUpAction,
  createFollowUpAction,
  listFollowUpsAction,
} from "@/app/actions/collab";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import type { FollowUpView } from "@/server/follow-ups";
import { useTaskData } from "./use-task-data";

const DAYS = [
  [1, "Mon"],
  [2, "Tue"],
  [3, "Wed"],
  [4, "Thu"],
  [5, "Fri"],
  [6, "Sat"],
  [0, "Sun"],
] as const;

export function FollowUps({
  taskId,
  assignees,
  accountableId,
}: {
  taskId: string;
  assignees: { id: string; name: string }[];
  accountableId: string | null;
}) {
  const [data, reload] = useTaskData(taskId, listFollowUpsAction, [
    "follow_up",
    "follow_up_request",
  ]);
  const [open, setOpen] = useState(false);
  if (!data || (!data.canCreate && data.items.length === 0)) return null;
  return (
    <section className="border-border border-b py-4" aria-labelledby={`fu-h-${taskId}`}>
      <div className="mb-2 flex items-center gap-2">
        <h3 id={`fu-h-${taskId}`} className="flex items-center gap-2 text-sm font-medium">
          <BellRing className="text-fg-subtle size-4" aria-hidden /> Follow-ups
        </h3>
        {data.canCreate && assignees.length > 0 && (
          <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setOpen(true)}>
            Ask for an update
          </Button>
        )}
      </div>
      {data.items.length === 0 ? (
        <p className="text-fg-subtle text-sm">No follow-ups scheduled.</p>
      ) : (
        <ul className="space-y-1.5">
          {data.items.map((f) => (
            <FollowUpRow key={f.id} f={f} onChanged={reload} />
          ))}
        </ul>
      )}
      <NewFollowUp
        open={open}
        onOpenChange={setOpen}
        taskId={taskId}
        assignees={assignees}
        accountableId={accountableId}
        onCreated={reload}
      />
    </section>
  );
}

function FollowUpRow({ f, onChanged }: { f: FollowUpView; onChanged: () => void }) {
  return (
    <li className="flex items-center gap-2 text-sm">
      <span className="min-w-0 flex-1">
        <span className="font-medium">{f.assignee}</span>{" "}
        <span className="text-fg-muted">· {f.schedule}</span>
        {f.nextAt && (
          <span className="text-fg-subtle block text-xs">
            Next{" "}
            {new Date(f.nextAt).toLocaleString(undefined, {
              dateStyle: "medium",
              timeStyle: "short",
            })}
            {f.lastState && ` · last: ${f.lastState.toLowerCase().replace("_", " ")}`}
          </span>
        )}
      </span>
      {f.canCancel && (
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={`Cancel follow-up with ${f.assignee}`}
          onClick={async () => {
            const r = await cancelFollowUpAction(f.id).catch(() => null);
            if (!r?.ok) toast.error((r && !r.ok && r.error) || "Couldn’t cancel.");
            else toast("Follow-up cancelled");
            onChanged();
          }}
        >
          <X />
        </Button>
      )}
    </li>
  );
}

function NewFollowUp({
  open,
  onOpenChange,
  taskId,
  assignees,
  accountableId,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  taskId: string;
  assignees: { id: string; name: string }[];
  accountableId: string | null;
  onCreated: () => void;
}) {
  const [when, setWhen] = useState<"now" | "once" | "recurring">("now");
  const [days, setDays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title="Ask for an update"
      description="They get a popup they answer with progress and notes. Asks wait for their working hours."
    >
      <form
        className="grid gap-3"
        onSubmit={async (e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          const at = String(f.get("at") ?? "");
          setBusy(true);
          const r = await createFollowUpAction(taskId, {
            assigneeId: String(f.get("assignee") ?? ""),
            onceAt:
              when === "now"
                ? "now"
                : when === "once" && at
                  ? new Date(at).toISOString()
                  : undefined,
            recurTime: when === "recurring" ? String(f.get("time") ?? "") : undefined,
            recurDays: when === "recurring" ? days : undefined,
            windowHours: Number(f.get("window") ?? 4),
            note: String(f.get("note") ?? ""),
          }).catch(() => null);
          setBusy(false);
          if (!r?.ok) return setError((r && !r.ok && r.error) || "Couldn’t schedule. Try again.");
          setError(null);
          onOpenChange(false);
          toast(when === "now" ? "Update requested" : "Follow-up scheduled");
          onCreated();
        }}
      >
        <label className="grid gap-1">
          <span className="text-sm font-medium">Ask</span>
          <select
            name="assignee"
            defaultValue={accountableId ?? assignees[0]?.id}
            className="border-border-strong bg-bg h-8 rounded-md border px-2 text-sm"
          >
            {assignees.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
        <fieldset className="grid gap-1">
          <legend className="mb-1 text-sm font-medium">When</legend>
          <div className="flex flex-wrap gap-3 text-sm">
            {(
              [
                ["now", "Now"],
                ["once", "Once, later"],
                ["recurring", "Recurring"],
              ] as const
            ).map(([v, l]) => (
              <label key={v} className="flex items-center gap-1.5">
                <input type="radio" name="when" checked={when === v} onChange={() => setWhen(v)} />
                {l}
              </label>
            ))}
          </div>
        </fieldset>
        {when === "once" && (
          <label className="grid gap-1">
            <span className="text-sm font-medium">Date and time</span>
            <Input name="at" type="datetime-local" required />
          </label>
        )}
        {when === "recurring" && (
          <div className="grid gap-2">
            <label className="grid gap-1">
              <span className="text-sm font-medium">Time (their time zone)</span>
              <Input name="time" type="time" defaultValue="10:00" required />
            </label>
            <div role="group" aria-label="Days" className="flex flex-wrap gap-1">
              {DAYS.map(([d, l]) => (
                <button
                  key={d}
                  type="button"
                  aria-pressed={days.includes(d)}
                  onClick={() =>
                    setDays((xs) => (xs.includes(d) ? xs.filter((x) => x !== d) : [...xs, d]))
                  }
                  className="border-border aria-pressed:border-accent aria-pressed:bg-accent/10 h-7 rounded border px-2 text-xs"
                >
                  {l}
                </button>
              ))}
            </div>
          </div>
        )}
        <label className="grid gap-1">
          <span className="text-sm font-medium">Reply within (working hours)</span>
          <Input name="window" type="number" min={1} max={40} defaultValue={4} />
        </label>
        <label className="grid gap-1">
          <span className="text-sm font-medium">Note</span>
          <Input name="note" placeholder="Optional, shown with the ask" maxLength={500} />
        </label>
        {error && (
          <p role="alert" className="text-danger text-sm">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={busy}>
            {when === "now" ? "Ask now" : "Schedule"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

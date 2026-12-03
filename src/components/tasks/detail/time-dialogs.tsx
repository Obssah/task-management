"use client";

/** Log, edit and remove time entries (SPEC.md §5.6). Loaded when one of them opens (§12). */
import { useState } from "react";
import { toast } from "@/lib/toast";
import { deleteEntryAction } from "@/app/actions/time";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { cn, formatDuration } from "@/lib/utils";
import type { TaskTimeView } from "@/server/time/entries";

type Entry = TaskTimeView["entries"][number];

const fmtDay = (iso: string) =>
  new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short" }).format(
    new Date(iso),
  );
const fmtTime = (iso: string) =>
  new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", hour12: false }).format(
    new Date(iso),
  );
const localISODate = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export interface EntryValues {
  date: string;
  start?: string;
  end?: string;
  durationMin?: number;
  note?: string;
  reason?: string;
}

export function EntryDialog({
  open,
  onClose,
  title,
  entry,
  needsReason = false,
  submit,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  entry?: Entry | null;
  needsReason?: boolean;
  /** Resolves to an error message, or null on success. */
  submit: (v: EntryValues) => Promise<string | null>;
}) {
  const [mode, setMode] = useState<"range" | "duration">("range");
  const [date, setDate] = useState(localISODate());
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [duration, setDuration] = useState("");
  const [note, setNote] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Fill the form whenever it opens.
  const [seen, setSeen] = useState<string | null>(null);
  const key = open ? (entry?.id ?? "new") : null;
  if (key !== seen) {
    setSeen(key);
    if (open) {
      setMode("range");
      setDate(entry ? localISODate(new Date(entry.start)) : localISODate());
      setStart(entry ? fmtTime(entry.start) : "");
      setEnd(entry?.end ? fmtTime(entry.end) : "");
      setDuration("");
      setNote(entry?.note ?? "");
      setReason("");
      setError(null);
    }
  }

  return (
    <Modal open={open} onOpenChange={(o) => !o && onClose()} title={title}>
      <form
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          const dm = Number(duration.replace(",", "."));
          const err = await submit({
            date,
            ...(mode === "range"
              ? { start, end }
              : { durationMin: /h/i.test(duration) ? undefined : Math.round(dm) }),
            note,
            ...(needsReason ? { reason } : {}),
          }).catch(() => "You’re offline. Try again.");
          setBusy(false);
          if (err) setError(err);
          else onClose();
        }}
      >
        {!entry && (
          <div role="radiogroup" aria-label="How to log" className="flex gap-1 text-sm">
            {(["range", "duration"] as const).map((m) => (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={mode === m}
                onClick={() => setMode(m)}
                className={cn(
                  "rounded-md px-2.5 py-1",
                  mode === m ? "bg-bg-muted font-medium" : "text-fg-muted hover:bg-bg-hover",
                )}
              >
                {m === "range" ? "Start and end" : "Duration"}
              </button>
            ))}
          </div>
        )}
        <div className="grid grid-cols-3 gap-2">
          <label className="text-sm">
            <span className="text-fg-subtle mb-1 block text-xs">Date</span>
            <Input
              type="date"
              value={date}
              max={localISODate()}
              onChange={(e) => setDate(e.target.value)}
              required
            />
          </label>
          {mode === "range" ? (
            <>
              <label className="text-sm">
                <span className="text-fg-subtle mb-1 block text-xs">Start</span>
                <Input
                  type="time"
                  value={start}
                  onChange={(e) => setStart(e.target.value)}
                  required
                />
              </label>
              <label className="text-sm">
                <span className="text-fg-subtle mb-1 block text-xs">End</span>
                <Input type="time" value={end} onChange={(e) => setEnd(e.target.value)} required />
              </label>
            </>
          ) : (
            <label className="col-span-2 text-sm">
              <span className="text-fg-subtle mb-1 block text-xs">Minutes</span>
              <Input
                inputMode="numeric"
                value={duration}
                onChange={(e) => setDuration(e.target.value)}
                placeholder="e.g. 45"
                required
              />
            </label>
          )}
        </div>
        <label className="block text-sm">
          <span className="text-fg-subtle mb-1 block text-xs">Note (optional)</span>
          <Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
        </label>
        {needsReason && (
          <label className="block text-sm">
            <span className="text-fg-subtle mb-1 block text-xs">Reason for the correction</span>
            <Input value={reason} onChange={(e) => setReason(e.target.value)} required />
          </label>
        )}
        {mode === "duration" && (
          <p className="text-fg-subtle text-xs">
            It goes into the first free time that day, from the start of your working hours.
          </p>
        )}
        {error && (
          <p role="alert" className="text-danger text-sm">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={busy}>
            Save
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function RemoveDialog({
  entry,
  onClose,
  onDone,
}: {
  entry: Entry | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Modal
      open={!!entry}
      onOpenChange={(o) => !o && onClose()}
      title="Remove this entry?"
      description={
        entry
          ? `${formatDuration(entry.minutes * 60_000)} by ${entry.person} on ${fmtDay(entry.start)}. It stays in the audit log.`
          : undefined
      }
    >
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!entry) return;
          setBusy(true);
          const r = await deleteEntryAction(entry.id, reason).catch(() => null);
          setBusy(false);
          if (!r?.ok) return void toast.error(r?.error ?? "You’re offline. Try again.");
          toast("Entry removed.");
          setReason("");
          onClose();
          onDone();
        }}
      >
        {entry?.needsReason && (
          <label className="mb-3 block text-sm">
            <span className="text-fg-subtle mb-1 block text-xs">Reason for the correction</span>
            <Input value={reason} onChange={(e) => setReason(e.target.value)} required />
          </label>
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="danger" disabled={busy}>
            Remove
          </Button>
        </div>
      </form>
    </Modal>
  );
}

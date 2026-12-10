"use client";

/**
 * Ask for a correction to your own day, or (reporting manager, Admin) record a punch for a
 * report, which counts at once (SPEC.md §15.6). Times are typed as they read on the clock
 * where the person works.
 */
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { instantOn } from "@/lib/attendance-view";
import { PUNCH_LABEL, PUNCH_TYPES } from "@/lib/domain/attendance";
import { toast } from "@/lib/toast";
import { call } from "./api";

export const selectClass =
  "border-border-strong bg-bg-elevated text-fg h-8 w-full rounded-md border px-2 text-sm";

export function CorrectionDialog({
  open,
  onOpenChange,
  timezone,
  date = "",
  maxDate,
  person,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  timezone: string;
  date?: string;
  /** Today where the person works. */
  maxDate: string;
  /** Set when a manager records a punch for someone. */
  person?: { id: string; name: string };
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(f: FormData) {
    setError(null);
    setBusy(true);
    const r = await call("/corrections", {
      ...(person ? { userId: person.id } : {}),
      date: String(f.get("date")),
      type: String(f.get("type")),
      at: instantOn(
        String(f.get("date")),
        String(f.get("time")),
        f.get("nextDay") === "on",
        timezone,
      ),
      reason: String(f.get("reason")),
    });
    setBusy(false);
    if (!r.ok) return setError(r.error);
    toast(person ? `Punch recorded for ${person.name}.` : "Sent to your manager.");
    onOpenChange(false);
    router.refresh();
  }

  return (
    <Modal
      open={open}
      onOpenChange={(o) => {
        setError(null);
        onOpenChange(o);
      }}
      title={person ? `Record a punch for ${person.name}` : "Ask for a correction"}
      description={
        person
          ? "It counts at once and is marked as a correction. The person is told."
          : "Your manager decides. The original punch is kept."
      }
    >
      <form
        className="grid gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void submit(new FormData(e.currentTarget));
        }}
      >
        <label className="grid gap-1 text-sm">
          <span className="font-medium">Punch</span>
          <select name="type" className={selectClass} defaultValue="CLOCK_IN">
            {PUNCH_TYPES.map((t) => (
              <option key={t} value={t}>
                {PUNCH_LABEL[t]}
              </option>
            ))}
          </select>
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="grid gap-1 text-sm">
            <span className="font-medium">Day</span>
            <Input type="date" name="date" defaultValue={date} max={maxDate} required />
          </label>
          <label className="grid gap-1 text-sm">
            <span className="font-medium">Time</span>
            <Input type="time" name="time" required />
          </label>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="nextDay" className="accent-accent size-4" />
          After midnight, at the end of a night shift
        </label>
        <label className="grid gap-1 text-sm">
          <span className="font-medium">What happened?</span>
          <Input
            name="reason"
            required
            minLength={3}
            maxLength={500}
            placeholder="For example: my phone was flat"
          />
        </label>
        {error && (
          <p role="alert" className="text-danger text-sm">
            {error}
          </p>
        )}
        <div className="mt-1 flex justify-end gap-2">
          <Button onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={busy}>
            {person ? "Record punch" : "Send request"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/** A button that opens the dialog. */
export function CorrectionButton({
  label,
  ...props
}: { label: string } & Omit<Parameters<typeof CorrectionDialog>[0], "open" | "onOpenChange">) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}>
        {label}
      </Button>
      <CorrectionDialog {...props} open={open} onOpenChange={setOpen} />
    </>
  );
}

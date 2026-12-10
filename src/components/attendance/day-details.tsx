"use client";

/** One day's punches: how each was made, what was flagged, and its photo on request. */
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/dialog";
import { clock, dayLabel, flagText } from "@/lib/attendance-view";
import { PUNCH_LABEL } from "@/lib/domain/attendance";
import type { RecordDay } from "@/server/attendance/board";

const SOURCE: Record<string, string> = {
  PHONE: "At the office",
  FIELD: "Field work",
  CORRECTION: "Correction",
  AUTO_CLOSE: "Closed by the system",
};
const REVIEW: Record<string, string> = {
  PENDING: "Waiting for review",
  ACCEPTED: "Accepted",
  REJECTED: "Rejected, doesn’t count",
};

/** Loaded only when asked for: looking at someone else's photo is written to the audit log. */
export function PunchPhoto({
  punchId,
  alt,
  shown = false,
}: {
  punchId: string;
  alt: string;
  /** The viewer has already asked for it. */
  shown?: boolean;
}) {
  const [state, setState] = useState<"hidden" | "shown" | "gone">(shown ? "shown" : "hidden");
  if (state === "hidden")
    return (
      <Button size="sm" onClick={() => setState("shown")}>
        See photo
      </Button>
    );
  if (state === "gone")
    return <p className="text-fg-subtle text-xs">No photo. It may have been deleted by now.</p>;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- private, never cached or resized
    <img
      src={`/api/attendance/photo/${punchId}`}
      alt={alt}
      onError={() => setState("gone")}
      className="border-border bg-bg-muted h-40 w-32 rounded-md border object-cover"
    />
  );
}

export function DayDetails({ day, person }: { day: RecordDay; person: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        size="sm"
        variant="ghost"
        onClick={() => setOpen(true)}
        aria-label={`Details for ${dayLabel(day.date)}`}
      >
        Details
      </Button>
      <Modal open={open} onOpenChange={setOpen} title={dayLabel(day.date)}>
        <ul className="divide-border divide-y">
          {day.punches.map((p) => (
            <li key={p.id} className="flex items-start justify-between gap-3 py-3 first:pt-0">
              <div className="min-w-0 text-sm">
                <p className="font-medium">
                  {PUNCH_LABEL[p.type]}{" "}
                  <span className="tabular font-normal">{clock(p.at, day.timezone)}</span>
                </p>
                <p className="text-fg-muted">{SOURCE[p.source] ?? p.source}</p>
                {p.flags.map((f) => (
                  <p key={f} className="text-warning">
                    {flagText(f)}
                  </p>
                ))}
                {REVIEW[p.reviewState] && (
                  <p className="text-fg-subtle text-xs">{REVIEW[p.reviewState]}</p>
                )}
              </div>
              {(p.source === "PHONE" || p.source === "FIELD") && (
                <PunchPhoto
                  punchId={p.id}
                  alt={`${person}, ${PUNCH_LABEL[p.type]} on ${dayLabel(day.date)}`}
                />
              )}
            </li>
          ))}
        </ul>
      </Modal>
    </>
  );
}

/** Today at a glance: where the day stands, its punches, and how to make the next one. */
import { MapPin, QrCode, Smartphone } from "lucide-react";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { clock, mins, PUNCH_SHORT } from "@/lib/attendance-view";
import { PUNCH_LABEL, PUNCH_TYPES, type PunchType } from "@/lib/domain/attendance";
import { cn } from "@/lib/utils";
import type { MyAttendance } from "@/server/attendance/me";

const NOW: Record<PunchType, string> = {
  CLOCK_IN: "At work",
  LUNCH_OUT: "At lunch",
  LUNCH_IN: "At work",
  CLOCK_OUT: "Done for the day",
};

export function TodayCard({ me }: { me: MyAttendance }) {
  const { today, timezone } = me;
  const last = today.punches[today.punches.length - 1];
  const closed = today.day !== null && today.day.state !== "OPEN" && today.day.state !== "COMPLETE";
  const headline = closed
    ? today.day!.state === "ABSENT"
      ? "Marked absent"
      : "Today was closed without a clock out"
    : last
      ? NOW[last.type]
      : "Not clocked in yet";
  return (
    <section
      aria-labelledby="today-h"
      className="border-border m-4 space-y-4 rounded-md border p-4 sm:m-6"
    >
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 id="today-h" className="text-xl font-semibold">
          {headline}
        </h2>
        {last && !closed && (
          <p className="text-fg-muted tabular text-sm">since {clock(last.at, timezone)}</p>
        )}
        {!!today.day?.lateMin && (
          <p className="text-warning text-sm">Late by {mins(today.day.lateMin)}</p>
        )}
        {today.day?.scheduledStart && today.day.scheduledEnd && (
          <p className="text-fg-subtle tabular text-sm sm:ml-auto">
            Working hours {clock(today.day.scheduledStart, timezone)} to{" "}
            {clock(today.day.scheduledEnd, timezone)}
          </p>
        )}
      </div>

      <ol aria-label="Today’s punches" className="grid grid-cols-4 gap-2">
        {PUNCH_TYPES.map((t) => {
          const p = today.punches.find((x) => x.type === t);
          return (
            <li
              key={t}
              className={cn("border-t-2 pt-2", p ? "border-accent" : "border-border-strong")}
            >
              <span className="text-fg-subtle block text-xs">
                <span aria-hidden>{PUNCH_SHORT[t]}</span>
                <span className="sr-only">{PUNCH_LABEL[t]}</span>
              </span>
              <span className={cn("tabular text-base", p ? "font-medium" : "text-fg-subtle")}>
                {p ? clock(p.at, timezone) : "–"}
              </span>
            </li>
          );
        })}
      </ol>

      {!me.active ? (
        <div className="bg-bg-subtle flex flex-wrap items-center gap-3 rounded-md p-3 text-sm">
          <Smartphone className="text-fg-subtle size-4 shrink-0" aria-hidden />
          <p className="min-w-0 flex-1">
            {me.pending
              ? "Your phone is waiting for approval. You can clock in once your manager approves it."
              : "Register your phone before your first clock in. It takes a minute."}
          </p>
          <Link
            href="/attendance/phone"
            className={buttonVariants({ variant: me.pending ? "secondary" : "primary" })}
          >
            {me.pending ? "See my phone" : "Register my phone"}
          </Link>
        </div>
      ) : today.next.length > 0 ? (
        <div className="bg-bg-subtle flex flex-wrap items-center gap-3 rounded-md p-3 text-sm">
          <QrCode className="text-fg-subtle size-4 shrink-0" aria-hidden />
          <p className="min-w-0 flex-1">
            Next: {today.next.map((t) => PUNCH_LABEL[t].toLowerCase()).join(" or ")}. Scan the code
            on the screen at the office entrance with your phone’s camera.
          </p>
          {me.fieldToday && (
            <Link
              href="/attendance/punch?field=1"
              className={buttonVariants({ variant: "primary" })}
            >
              <MapPin /> Field work punch
            </Link>
          )}
        </div>
      ) : null}
    </section>
  );
}

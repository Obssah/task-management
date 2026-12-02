"use client";

import { ChevronLeft, ChevronRight, Lock, Plus, Send } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/misc";
import { SCHEDULED_MIN_PER_DAY, timesheet, WEEK_DAYS } from "@/lib/sample/more";
import { cn, formatDuration } from "@/lib/utils";

const dayLabel = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "UTC" });
const dayNum = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});
const TODAY = "2026-12-02";
const fmt = (min: number) => (min === 0 ? "" : formatDuration(min * 60_000));

export function Timesheet() {
  const [rows] = useState(timesheet);
  const [submitted, setSubmitted] = useState(false);
  const [adding, setAdding] = useState(false);
  const dayTotals = WEEK_DAYS.map((_, d) => rows.reduce((s, r) => s + (r.minutes[d] ?? 0), 0));
  const weekTotal = dayTotals.reduce((a, b) => a + b, 0);
  const workdays = 5;
  const utilisation = Math.round((weekTotal / (SCHEDULED_MIN_PER_DAY * workdays)) * 100);

  return (
    <div>
      <PageHeader
        title="Timesheet"
        meta={`Week of ${dayNum.format(new Date(`${WEEK_DAYS[0]}T00:00:00Z`))}`}
        actions={
          <>
            <Button size="icon-sm" variant="ghost" aria-label="Previous week">
              <ChevronLeft />
            </Button>
            <Button size="icon-sm" variant="ghost" aria-label="Next week">
              <ChevronRight />
            </Button>
            <Button size="sm" onClick={() => setAdding(true)} disabled={submitted}>
              <Plus /> Add time
            </Button>
            <Button
              size="sm"
              variant="primary"
              disabled={submitted}
              onClick={() => {
                setSubmitted(true);
                toast("Timesheet sent to Abebe for approval", {
                  action: { label: "Undo", onClick: () => setSubmitted(false) },
                });
              }}
            >
              <Send /> {submitted ? "Submitted" : "Submit week"}
            </Button>
          </>
        }
      />

      <div className="border-border grid gap-3 border-b px-4 py-4 sm:grid-cols-3 sm:px-6">
        <Summary label="Logged this week" value={formatDuration(weekTotal * 60_000)} />
        <Summary
          label="Scheduled"
          value={formatDuration(SCHEDULED_MIN_PER_DAY * workdays * 60_000)}
        />
        <Summary label="Utilisation" value={`${utilisation}%`} />
      </div>

      {submitted && (
        <p className="border-border bg-bg-subtle text-fg-muted flex items-center gap-2 border-b px-4 py-2 text-sm sm:px-6">
          <Lock className="size-4" aria-hidden /> Waiting for approval. Entries are locked until
          it’s decided.
        </p>
      )}

      <div tabIndex={0} role="region" aria-label="Hours this week" className="overflow-x-auto">
        <table className="w-full min-w-[760px] border-collapse text-sm whitespace-nowrap">
          <caption className="sr-only">Hours per task per day, week of {WEEK_DAYS[0]}</caption>
          <thead>
            <tr className="border-border text-fg-subtle h-10 border-b text-xs font-medium">
              <th scope="col" className="px-4 text-left font-medium sm:px-6">
                Task
              </th>
              {WEEK_DAYS.map((d) => (
                <th
                  key={d}
                  scope="col"
                  className={cn("w-20 px-2 text-right font-medium", d === TODAY && "text-fg")}
                >
                  {dayLabel.format(new Date(`${d}T00:00:00Z`))}{" "}
                  <span className="tabular">
                    {dayNum.format(new Date(`${d}T00:00:00Z`)).split(" ")[1]}
                  </span>
                </th>
              ))}
              <th scope="col" className="w-24 px-4 text-right font-medium sm:px-6">
                Total
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const total = r.minutes.reduce((a, b) => a + b, 0);
              return (
                <tr key={r.label} className="border-border hover:bg-bg-subtle h-11 border-b">
                  <th scope="row" className="max-w-0 px-4 text-left font-normal sm:px-6">
                    {r.restricted ? (
                      <span
                        className="text-fg-muted inline-flex items-center gap-1.5"
                        title="Hours on tasks you can't see. Only the duration is shown."
                      >
                        <Lock className="size-3.5" aria-hidden /> Restricted work
                      </span>
                    ) : (
                      <Link href={`/tasks/${r.taskId}`} className="block truncate hover:underline">
                        {r.label}
                      </Link>
                    )}
                  </th>
                  {r.minutes.map((m, d) => (
                    <td
                      key={d}
                      className={cn(
                        "tabular px-2 text-right",
                        WEEK_DAYS[d] === TODAY && "bg-bg-subtle",
                        d >= 5 ? "text-fg-subtle" : "text-fg-muted",
                      )}
                    >
                      {fmt(m)}
                    </td>
                  ))}
                  <td className="tabular px-4 text-right font-medium sm:px-6">{fmt(total)}</td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr className="h-11 font-medium">
              <th scope="row" className="px-4 text-left sm:px-6">
                Total
              </th>
              {dayTotals.map((m, d) => (
                <td
                  key={d}
                  className={cn(
                    "tabular px-2 text-right",
                    WEEK_DAYS[d] === TODAY && "bg-bg-subtle",
                    d < 5 && m > SCHEDULED_MIN_PER_DAY && "text-warning",
                  )}
                >
                  {fmt(m)}
                </td>
              ))}
              <td className="tabular px-4 text-right sm:px-6">{fmt(weekTotal)}</td>
            </tr>
          </tfoot>
        </table>
      </div>

      <Modal
        open={adding}
        onOpenChange={setAdding}
        title="Add time"
        description="Manual entries can’t overlap other entries or be in the future."
      >
        <form
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            setAdding(false);
            toast("Time added");
          }}
        >
          <label className="grid gap-1">
            <span className="text-sm font-medium">Task</span>
            <Input defaultValue="WEB-101 Design the task detail side panel" required />
          </label>
          <div className="grid grid-cols-3 gap-2">
            <label className="grid gap-1">
              <span className="text-sm font-medium">Date</span>
              <Input type="date" defaultValue={TODAY} max={TODAY} required />
            </label>
            <label className="grid gap-1">
              <span className="text-sm font-medium">Start</span>
              <Input type="time" defaultValue="13:00" required />
            </label>
            <label className="grid gap-1">
              <span className="text-sm font-medium">End</span>
              <Input type="time" defaultValue="14:30" required />
            </label>
          </div>
          <label className="grid gap-1">
            <span className="text-sm font-medium">Note</span>
            <Input placeholder="Optional" />
          </label>
          <div className="flex justify-end gap-2 pt-1">
            <Button onClick={() => setAdding(false)}>Cancel</Button>
            <Button type="submit" variant="primary">
              Add time
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

function Summary({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-fg-subtle text-xs">{label}</p>
      <p className="tabular text-xl font-semibold">{value}</p>
    </div>
  );
}

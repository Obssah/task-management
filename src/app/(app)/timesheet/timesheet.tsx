"use client";

import { Check, ChevronLeft, ChevronRight, Download, Lock, Send, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "@/lib/toast";
import { decideWeekAction, submitWeekAction } from "@/app/actions/time";
import { Button, buttonVariants } from "@/components/ui/button";
import { Modal } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { EmptyState, PageHeader } from "@/components/ui/misc";
import { RESTRICTED_ROW } from "@/lib/domain/time-entries";
import { cn, formatDuration } from "@/lib/utils";
import type { WeekView } from "@/server/time/timesheets";

const utc = (d: string) => new Date(`${d}T00:00:00Z`);
const dayLabel = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "UTC" });
const dayNum = new Intl.DateTimeFormat("en-US", { day: "numeric", timeZone: "UTC" });
const longDay = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});
const fmt = (min: number) => (min ? formatDuration(min * 60_000) : "");
const shift = (d: string, days: number) =>
  new Date(utc(d).getTime() + days * 86_400_000).toISOString().slice(0, 10);

const STATE_TEXT = {
  SUBMITTED: "Waiting for approval. The week is locked until it’s decided.",
  APPROVED: "Approved. The week is locked.",
  REJECTED: "Declined. Fix the entries and submit again.",
} as const;

export function Timesheet({ week: w, viewerId }: { week: WeekView; viewerId: string }) {
  const router = useRouter();
  const [busy, startBusy] = useTransition();
  const [declining, setDeclining] = useState(false);
  const [comment, setComment] = useState("");
  const own = w.person.id === viewerId;
  const href = (week: string, user = w.person.id) =>
    `/timesheet?week=${week}${user !== viewerId ? `&user=${user}` : ""}`;
  const workdays = w.dates.filter((_, i) => i < 5).length;
  const utilisation = w.scheduledMin ? Math.round((w.total / w.scheduledMin) * 100) : null;
  const dailyScheduled = workdays ? w.scheduledMin / workdays : 0;
  const exportHref = (format: "csv" | "xlsx") =>
    `/api/timesheet/export?format=${format}&week=${w.weekStart}${own ? "" : `&user=${w.person.id}`}`;

  const decide = (approve: boolean) =>
    startBusy(async () => {
      if (!w.sheet) return;
      const r = await decideWeekAction(w.sheet.id, approve, comment).catch(() => null);
      if (!r?.ok) return void toast.error(r?.error ?? "You’re offline. Try again.");
      toast(approve ? "Timesheet approved." : "Timesheet declined.");
      setDeclining(false);
      setComment("");
      router.refresh();
    });

  return (
    <div>
      <PageHeader
        title={own ? "Timesheet" : `${w.person.name}’s timesheet`}
        meta={`Week of ${longDay.format(utc(w.weekStart))}`}
        actions={
          <>
            {w.people.length > 1 && (
              <label className="sr-only" htmlFor="ts-person">
                Person
              </label>
            )}
            {w.people.length > 1 && (
              <select
                id="ts-person"
                className="border-border bg-bg h-7 rounded-md border px-2 text-sm"
                value={w.person.id}
                onChange={(e) => router.push(href(w.weekStart, e.target.value))}
              >
                {w.people.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.id === viewerId ? `${p.name} (you)` : p.name}
                  </option>
                ))}
              </select>
            )}
            <Link
              href={href(shift(w.weekStart, -7))}
              aria-label="Previous week"
              className={buttonVariants({ size: "icon-sm", variant: "ghost" })}
            >
              <ChevronLeft />
            </Link>
            <Link
              href={href(shift(w.weekStart, 7))}
              aria-label="Next week"
              className={buttonVariants({ size: "icon-sm", variant: "ghost" })}
            >
              <ChevronRight />
            </Link>
            <a
              href={exportHref("csv")}
              download
              className={buttonVariants({ size: "sm", variant: "ghost" })}
            >
              <Download /> CSV
            </a>
            <a
              href={exportHref("xlsx")}
              download
              className={buttonVariants({ size: "sm", variant: "ghost" })}
            >
              <Download /> Excel
            </a>
            {w.canSubmit && (
              <Button
                size="sm"
                variant="primary"
                disabled={busy}
                onClick={() =>
                  startBusy(async () => {
                    const r = await submitWeekAction(w.weekStart).catch(() => null);
                    if (!r?.ok) return void toast.error(r?.error ?? "You’re offline. Try again.");
                    toast("Timesheet sent for approval.");
                    router.refresh();
                  })
                }
              >
                <Send /> Submit week
              </Button>
            )}
          </>
        }
      />

      <div className="border-border grid gap-3 border-b px-4 py-4 sm:grid-cols-3 sm:px-6">
        <Summary label="Logged this week" value={formatDuration(w.total * 60_000)} />
        <Summary label="Scheduled" value={formatDuration(w.scheduledMin * 60_000)} />
        <Summary label="Utilisation" value={utilisation === null ? "—" : `${utilisation}%`} />
      </div>

      {w.sheet && (
        <div
          className={cn(
            "border-border flex flex-wrap items-center gap-2 border-b px-4 py-2 text-sm sm:px-6",
            w.sheet.state === "REJECTED" ? "bg-danger/5 text-fg" : "bg-bg-subtle text-fg-muted",
          )}
          role="status"
        >
          <Lock className="size-4" aria-hidden />
          <span>
            {STATE_TEXT[w.sheet.state]}
            {w.sheet.decidedBy ? ` (${w.sheet.decidedBy})` : ""}
            {w.sheet.comment ? ` “${w.sheet.comment}”` : ""}
          </span>
          {w.canDecide && (
            <span className="ml-auto flex gap-2">
              <Button size="sm" disabled={busy} onClick={() => setDeclining(true)}>
                <X /> Decline
              </Button>
              <Button size="sm" variant="primary" disabled={busy} onClick={() => decide(true)}>
                <Check /> Approve
              </Button>
            </span>
          )}
        </div>
      )}
      {w.pendingMin > 0 && (
        <p className="border-border text-fg-muted border-b px-4 py-2 text-sm sm:px-6">
          {formatDuration(w.pendingMin * 60_000)} of manual time is waiting for approval and isn’t
          counted yet.
        </p>
      )}

      {w.rows.length === 0 ? (
        <EmptyState
          title={
            own
              ? "No time this week. Start a timer on a task, or log time from the task’s Time section."
              : "Nothing was logged this week."
          }
        />
      ) : (
        <div tabIndex={0} role="region" aria-label="Hours this week" className="overflow-x-auto">
          <table className="w-full min-w-[760px] border-collapse text-sm whitespace-nowrap">
            <caption className="sr-only">Hours per task per day, week of {w.weekStart}</caption>
            <thead>
              <tr className="border-border text-fg-subtle h-10 border-b text-xs font-medium">
                <th scope="col" className="px-4 text-left font-medium sm:px-6">
                  Task
                </th>
                {w.dates.map((d) => (
                  <th
                    key={d}
                    scope="col"
                    className={cn("w-20 px-2 text-right font-medium", d === w.today && "text-fg")}
                  >
                    {dayLabel.format(utc(d))}{" "}
                    <span className="tabular">{dayNum.format(utc(d))}</span>
                  </th>
                ))}
                <th scope="col" className="w-24 px-4 text-right font-medium sm:px-6">
                  Total
                </th>
              </tr>
            </thead>
            <tbody>
              {w.rows.map((r) => (
                <tr key={r.id} className="border-border hover:bg-bg-subtle h-11 border-b">
                  <th scope="row" className="max-w-0 px-4 text-left font-normal sm:px-6">
                    {r.id === RESTRICTED_ROW ? (
                      <span
                        className="text-fg-muted inline-flex items-center gap-1.5"
                        title="Time on tasks you can’t see. Only the duration is shown."
                      >
                        <Lock className="size-3.5" aria-hidden /> Restricted work
                      </span>
                    ) : (
                      <Link href={`/tasks/${r.id}`} className="block truncate hover:underline">
                        <span className="text-fg-subtle tabular mr-2">{r.key}</span>
                        {r.title}
                        {r.pending && (
                          <span className="text-fg-subtle ml-2 text-xs">(some pending)</span>
                        )}
                      </Link>
                    )}
                  </th>
                  {w.dates.map((d, i) => (
                    <td
                      key={d}
                      className={cn(
                        "tabular px-2 text-right",
                        d === w.today && "bg-bg-subtle",
                        i >= 5 ? "text-fg-subtle" : "text-fg-muted",
                      )}
                    >
                      {fmt(r.days[d] ?? 0)}
                    </td>
                  ))}
                  <td className="tabular px-4 text-right font-medium sm:px-6">{fmt(r.total)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="h-11 font-medium">
                <th scope="row" className="px-4 text-left sm:px-6">
                  Total
                </th>
                {w.dates.map((d, i) => (
                  <td
                    key={d}
                    className={cn(
                      "tabular px-2 text-right",
                      d === w.today && "bg-bg-subtle",
                      i < 5 &&
                        dailyScheduled &&
                        (w.perDay[d] ?? 0) > dailyScheduled &&
                        "text-warning",
                    )}
                  >
                    {fmt(w.perDay[d] ?? 0)}
                  </td>
                ))}
                <td className="tabular px-4 text-right sm:px-6">{fmt(w.total)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}

      <Modal
        open={declining}
        onOpenChange={setDeclining}
        title="Decline this timesheet?"
        description={`${w.person.name} will be asked to fix the week and submit it again.`}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            decide(false);
          }}
        >
          <label htmlFor="decline-why" className="mb-1 block text-sm font-medium">
            What needs to change?
          </label>
          <Input
            id="decline-why"
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            required
            autoFocus
          />
          <div className="mt-4 flex justify-end gap-2">
            <Button type="button" onClick={() => setDeclining(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="danger" disabled={busy || !comment.trim()}>
              Decline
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

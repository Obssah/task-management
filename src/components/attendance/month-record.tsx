/** A month of attendance as a table, with the month's totals (SPEC.md §15.5, §15.7). */
import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/misc";
import {
  clock,
  DAY_STATE,
  dayLabel,
  mins,
  monthLabel,
  PUNCH_SHORT,
  shiftMonth,
} from "@/lib/attendance-view";
import { PUNCH_TYPES } from "@/lib/domain/attendance";
import { cn, formatDuration } from "@/lib/utils";
import type { RecordDay } from "@/server/attendance/board";
import { DayDetails } from "./day-details";

const STATE_TONE: Record<string, string> = {
  ABSENT: "text-danger",
  INCOMPLETE: "text-warning",
  OPEN: "text-info",
};

export function MonthRecord({
  days,
  month,
  thisMonth,
  href,
  person,
}: {
  days: RecordDay[];
  month: string;
  thisMonth: string;
  /** The page showing this record, without the month: "/attendance" or "/attendance?user=…". */
  href: string;
  person: string;
}) {
  const to = (m: string) => `${href}${href.includes("?") ? "&" : "?"}month=${m}`;
  const sum = (k: "workedMin" | "overtimeMin") => days.reduce((t, d) => t + d[k], 0);
  const count = (ok: (d: RecordDay) => boolean) => String(days.filter(ok).length);
  const totals: [string, string][] = [
    ["Days worked", count((d) => d.state === "COMPLETE")],
    ["Hours worked", formatDuration(sum("workedMin") * 60_000)],
    ["Late days", count((d) => d.lateMin > 0)],
    ["Incomplete", count((d) => d.state === "INCOMPLETE")],
    ["Absent", count((d) => d.state === "ABSENT")],
    ["Overtime", formatDuration(sum("overtimeMin") * 60_000)],
  ];
  return (
    <section aria-labelledby="month-h">
      <div className="flex items-center gap-1 px-4 pt-5 pb-3 sm:px-6">
        <h2 id="month-h" className="mr-auto text-base font-semibold">
          {monthLabel(month)}
        </h2>
        <Link
          href={to(shiftMonth(month, -1))}
          scroll={false}
          aria-label="Previous month"
          className={buttonVariants({ size: "icon-sm", variant: "ghost" })}
        >
          <ChevronLeft />
        </Link>
        {month < thisMonth && (
          <Link
            href={to(shiftMonth(month, 1))}
            scroll={false}
            aria-label="Next month"
            className={buttonVariants({ size: "icon-sm", variant: "ghost" })}
          >
            <ChevronRight />
          </Link>
        )}
      </div>
      {days.length === 0 ? (
        <EmptyState title="Nothing recorded this month." />
      ) : (
        <>
          <dl className="grid grid-cols-3 gap-3 px-4 pb-4 sm:grid-cols-6 sm:px-6">
            {totals.map(([label, value]) => (
              <div key={label}>
                <dt className="text-fg-subtle text-xs">{label}</dt>
                <dd className="tabular text-lg font-semibold">{value}</dd>
              </div>
            ))}
          </dl>
          <div
            tabIndex={0}
            role="region"
            aria-label={`Days in ${monthLabel(month)}`}
            className="border-border relative overflow-x-auto border-t"
          >
            <table className="w-full min-w-[720px] text-sm whitespace-nowrap">
              <thead>
                <tr className="border-border text-fg-subtle h-9 border-b text-xs">
                  <th scope="col" className="px-4 text-left font-medium sm:px-6">
                    Day
                  </th>
                  <th scope="col" className="px-2 text-left font-medium">
                    Result
                  </th>
                  {PUNCH_TYPES.map((t) => (
                    <th key={t} scope="col" className="px-2 text-right font-medium">
                      {PUNCH_SHORT[t]}
                    </th>
                  ))}
                  <th scope="col" className="px-2 text-right font-medium">
                    Late
                  </th>
                  <th scope="col" className="px-2 text-right font-medium">
                    Worked
                  </th>
                  <th scope="col" className="px-2 text-right font-medium">
                    Overtime
                  </th>
                  <th scope="col" className="px-4 sm:px-6">
                    <span className="sr-only">Details</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {[...days].reverse().map((d) => (
                  <tr key={d.id} className="border-border hover:bg-bg-subtle h-11 border-b">
                    <th scope="row" className="px-4 text-left font-normal sm:px-6">
                      {dayLabel(d.date)}
                    </th>
                    <td className={cn("px-2", STATE_TONE[d.state] ?? "text-fg-muted")}>
                      {DAY_STATE[d.state] ?? d.state}
                      {d.punches.some((p) => p.source === "FIELD") && (
                        <span className="text-fg-subtle"> · field</span>
                      )}
                      {d.punches.some((p) => p.source === "CORRECTION") && (
                        <span className="text-fg-subtle"> · corrected</span>
                      )}
                    </td>
                    {PUNCH_TYPES.map((t) => {
                      const p = d.punches.find((x) => x.type === t);
                      return (
                        <td
                          key={t}
                          className={cn(
                            "tabular px-2 text-right",
                            p?.reviewState === "REJECTED" && "text-fg-subtle line-through",
                          )}
                        >
                          {p ? clock(p.at, d.timezone) : ""}
                        </td>
                      );
                    })}
                    <td className="tabular text-warning px-2 text-right">{mins(d.lateMin)}</td>
                    <td className="tabular px-2 text-right">{mins(d.workedMin)}</td>
                    <td className="tabular text-fg-muted px-2 text-right">{mins(d.overtimeMin)}</td>
                    <td className="px-4 text-right sm:px-6">
                      {d.punches.length > 0 && <DayDetails day={d} person={person} />}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}

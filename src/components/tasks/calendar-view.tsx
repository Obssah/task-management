"use client";

/** Calendar view (§3.3): tasks on their due dates, one month at a time. Loaded only when opened. */
import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { useStore } from "@/components/app/store";
import { Button } from "@/components/ui/button";
import { StatusIcon } from "@/components/ui/status";
import type { TaskView } from "@/lib/types";
import { cn } from "@/lib/utils";

const monthFmt = new Intl.DateTimeFormat("en-GB", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export default function CalendarView({
  tasks,
  today,
  hrefFor,
}: {
  tasks: TaskView[];
  today: string;
  hrefFor: (id: string) => string;
}) {
  const { local } = useStore();
  const [month, setMonth] = useState(today.slice(0, 7));
  const first = new Date(`${month}-01T00:00:00Z`);
  const offset = (first.getUTCDay() + 6) % 7;
  const daysIn = new Date(
    Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0),
  ).getUTCDate();
  const cells = Array.from({ length: Math.ceil((offset + daysIn) / 7) * 7 }, (_, i) => {
    const d = i - offset + 1;
    return d >= 1 && d <= daysIn ? `${month}-${String(d).padStart(2, "0")}` : null;
  });
  const byDay = new Map<string, TaskView[]>();
  for (const t of tasks.map(local)) if (t.due) byDay.set(t.due, [...(byDay.get(t.due) ?? []), t]);
  const shift = (n: number) => {
    const d = new Date(first);
    d.setUTCMonth(d.getUTCMonth() + n);
    setMonth(d.toISOString().slice(0, 7));
  };
  const undated = tasks.filter((t) => !t.due).length;

  return (
    <div className="p-4 sm:px-6">
      <div className="mb-3 flex items-center gap-2">
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="Previous month"
          onClick={() => shift(-1)}
        >
          <ChevronLeft />
        </Button>
        <h2 className="min-w-36 text-center text-sm font-medium" aria-live="polite">
          {monthFmt.format(first)}
        </h2>
        <Button size="icon-sm" variant="ghost" aria-label="Next month" onClick={() => shift(1)}>
          <ChevronRight />
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setMonth(today.slice(0, 7))}>
          Today
        </Button>
        {undated > 0 && (
          <span className="text-fg-subtle ml-auto text-xs">
            {undated} without a due date aren’t shown
          </span>
        )}
      </div>
      <div
        role="grid"
        aria-label={`Calendar, ${monthFmt.format(first)}`}
        className="border-border grid grid-cols-7 overflow-hidden rounded-md border"
      >
        <div role="row" className="contents">
          {DAYS.map((d) => (
            <div
              key={d}
              role="columnheader"
              className="border-border bg-bg-subtle text-fg-subtle border-b px-2 py-1 text-xs font-medium"
            >
              {d}
            </div>
          ))}
        </div>
        {Array.from({ length: cells.length / 7 }, (_, w) => (
          <div role="row" key={w} className="contents">
            {cells.slice(w * 7, w * 7 + 7).map((day, i) => {
              const items = day ? (byDay.get(day) ?? []) : [];
              return (
                <div
                  role="gridcell"
                  key={i}
                  className={cn(
                    "border-border min-h-24 border-r border-b p-1 last:border-r-0",
                    !day && "bg-bg-subtle",
                    day === today && "bg-accent-subtle",
                  )}
                >
                  {day && (
                    <p
                      className={cn(
                        "tabular px-1 text-xs",
                        day === today ? "text-accent-text font-semibold" : "text-fg-subtle",
                      )}
                    >
                      {Number(day.slice(8))}
                      <span className="sr-only">
                        {" "}
                        ({day}
                        {items.length ? `, ${items.length} due` : ""})
                      </span>
                    </p>
                  )}
                  <ul className="mt-0.5 space-y-0.5">
                    {items.slice(0, 4).map((t) => (
                      <li key={t.id}>
                        <Link
                          href={hrefFor(t.id)}
                          scroll={false}
                          className="hover:bg-bg-hover flex items-center gap-1 truncate rounded px-1 py-0.5 text-xs"
                          title={`${t.key} ${t.title}`}
                        >
                          <StatusIcon
                            status={t.status}
                            category={t.statusCategory}
                            className="size-3"
                          />
                          <span className="truncate">{t.title}</span>
                        </Link>
                      </li>
                    ))}
                    {items.length > 4 && (
                      <li className="text-fg-subtle px-1 text-xs">+{items.length - 4} more</li>
                    )}
                  </ul>
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

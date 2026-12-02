"use client";

/** Timeline view (§3.3): a bar per task from start (or created) to due. Loaded only when opened. */
import Link from "next/link";
import { useStore } from "@/components/app/store";
import { StatusIcon } from "@/components/ui/status";
import type { TaskView } from "@/lib/types";
import { cn } from "@/lib/utils";

const DAY = 86_400_000;
const dayFmt = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});

export default function TimelineView({
  tasks,
  today,
  hrefFor,
}: {
  tasks: TaskView[];
  today: string;
  hrefFor: (id: string) => string;
}) {
  const { local } = useStore();
  const dated = tasks.map(local).filter((t) => t.due);
  const t0 = new Date(`${today}T00:00:00Z`).getTime() - 7 * DAY;
  const days = 42;
  const pct = (iso: string) =>
    Math.max(
      0,
      Math.min(100, ((new Date(`${iso}T00:00:00Z`).getTime() - t0) / (days * DAY)) * 100),
    );
  const weeks = Array.from({ length: days / 7 }, (_, i) => new Date(t0 + i * 7 * DAY));

  if (!dated.length)
    return (
      <p className="text-fg-muted p-6 text-sm">
        No tasks have due dates yet, so there’s nothing to place on the timeline.
      </p>
    );
  return (
    <div className="overflow-x-auto p-4 sm:px-6">
      <div className="min-w-[720px]">
        <div
          className="border-border text-fg-subtle relative ml-56 h-7 border-b text-xs"
          aria-hidden
        >
          {weeks.map((w, i) => (
            <span
              key={i}
              className="absolute top-1"
              style={{ left: `${(i / weeks.length) * 100}%` }}
            >
              {dayFmt.format(w)}
            </span>
          ))}
          <span
            className="bg-accent absolute top-0 bottom-[-9999px] w-px"
            style={{ left: `${pct(today)}%` }}
          />
        </div>
        <ul aria-label="Timeline">
          {dated.map((t) => {
            const start = t.startDate && t.startDate <= t.due! ? t.startDate : t.due!;
            const left = pct(start);
            const width = Math.max(1.2, pct(t.due!) - left + 100 / days);
            return (
              <li key={t.id} className="border-border flex h-9 items-center border-b">
                <Link
                  href={hrefFor(t.id)}
                  scroll={false}
                  className="flex w-56 shrink-0 items-center gap-1.5 truncate pr-2 text-sm hover:underline"
                >
                  <StatusIcon status={t.status} category={t.statusCategory} />
                  <span className="text-fg-subtle tabular text-xs">{t.key}</span>
                  <span className="truncate">{t.title}</span>
                </Link>
                <div className="relative h-full flex-1">
                  <span
                    className={cn(
                      "absolute top-2 h-5 rounded",
                      t.statusCategory === "DONE" ? "bg-success-subtle" : "bg-accent-subtle",
                      "border-border-strong border",
                    )}
                    style={{ left: `${left}%`, width: `${width}%` }}
                    title={`${t.key}: ${start} → ${t.due}`}
                  >
                    <span className="sr-only">
                      {start} to {t.due}
                    </span>
                  </span>
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}

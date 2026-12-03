import { cn } from "@/lib/utils";

export interface HBar {
  key: string;
  label: string;
  value: number;
  /** Shown in place of the raw value. */
  display?: string;
  /** Extra line for the tooltip. */
  detail?: string;
  muted?: boolean;
}

/**
 * Horizontal bars, one hue (§9 status distribution, time by project, workload). Server
 * rendered: each row is focusable and shows its tooltip on hover or focus, without script.
 * The value is labelled at the end of each bar, so nothing depends on colour.
 */
export function HBars({
  data,
  title,
  marker,
}: {
  data: HBar[];
  title: string;
  /** Optional reference line per row (e.g. capacity), same scale as value. */
  marker?: (b: HBar) => number | null;
}) {
  const max = Math.max(1, ...data.map((d) => Math.max(d.value, marker?.(d) ?? 0)));
  return (
    <ul className="space-y-1.5" aria-label={title}>
      {data.map((d) => {
        const m = marker?.(d) ?? null;
        return (
          <li
            key={d.key}
            tabIndex={0}
            className="group hover:bg-bg-hover focus-visible:bg-bg-hover relative grid grid-cols-[minmax(0,10rem)_1fr] items-center gap-3 rounded px-1 py-0.5 outline-none"
            aria-label={`${d.label}: ${d.display ?? d.value}${d.detail ? `. ${d.detail}` : ""}`}
          >
            <span className="text-fg-muted truncate text-sm">{d.label}</span>
            <span className="flex items-center gap-2">
              <span className="relative h-3 flex-1">
                <span
                  className={cn(
                    "absolute inset-y-0 left-0 rounded-r-[4px]",
                    d.muted ? "bg-neutral" : "bg-series-1",
                  )}
                  style={{ width: `${(d.value / max) * 100}%`, minWidth: d.value > 0 ? 2 : 0 }}
                />
                {m !== null && (
                  <span
                    className="bg-fg absolute -inset-y-1 w-0.5"
                    style={{ left: `${(m / max) * 100}%` }}
                    aria-hidden
                  />
                )}
              </span>
              <span className="tabular text-fg w-20 shrink-0 text-right text-xs">
                {d.display ?? d.value}
              </span>
            </span>
            {d.detail && (
              <span
                role="tooltip"
                className="border-border bg-bg-elevated shadow-float pointer-events-none absolute top-full left-40 z-10 mt-1 hidden rounded-md border px-2 py-1 text-xs whitespace-nowrap group-hover:block group-focus-visible:block"
              >
                {d.detail}
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTransition } from "react";
import { cn } from "@/lib/utils";

export const selectClass =
  "h-8 max-w-44 rounded-md border border-border-strong bg-bg-elevated px-2 text-sm text-fg focus-visible:border-accent";

interface Opt {
  value: string;
  label: string;
}

/**
 * §9 filters, one row above the charts: scope, then the period, then dimensions. Each change
 * updates the URL, so a filtered dashboard can be shared and the back button works.
 */
export function Filters({
  scopes,
  scope,
  ranges,
  range,
  from,
  to,
  workspaces,
  projects,
  people,
  labels,
  values,
  compareText,
}: {
  scopes: Opt[];
  scope: string;
  ranges: Opt[];
  range: string;
  from: string;
  to: string;
  workspaces: Opt[];
  projects: Opt[];
  people: Opt[];
  labels: string[];
  values: { ws: string; project: string; user: string; priority: string; label: string };
  compareText: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const [pending, start] = useTransition();
  const set = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(sp.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    start(() => router.push(`${pathname}?${next.toString()}`, { scroll: false }));
  };
  const any = Object.values(values).some(Boolean);
  const select = (
    name: keyof typeof values,
    label: string,
    opts: Opt[],
    extra: Record<string, string | null> = {},
  ) =>
    opts.length > 0 && (
      <label className="text-fg-muted flex items-center gap-1.5 text-sm">
        <span>{label}</span>
        <select
          className={selectClass}
          value={values[name]}
          onChange={(e) => set({ [name]: e.target.value || null, ...extra })}
        >
          <option value="">All</option>
          {opts.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </label>
    );

  return (
    <div
      className="border-border flex flex-wrap items-center gap-x-3 gap-y-2 border-b px-4 py-2 sm:px-6"
      aria-busy={pending}
    >
      {scopes.length > 1 && (
        <div
          role="group"
          aria-label="Report on"
          className="border-border flex rounded-md border p-0.5 text-sm"
        >
          {scopes.map((s) => (
            <button
              key={s.value}
              type="button"
              aria-pressed={s.value === scope}
              onClick={() => set({ scope: s.value, user: null, ws: null, project: null })}
              className={cn(
                "text-fg-muted hover:text-fg rounded px-2 py-0.5",
                s.value === scope && "bg-bg-hover text-fg font-medium",
              )}
            >
              {s.label}
            </button>
          ))}
        </div>
      )}
      <label className="text-fg-muted flex items-center gap-1.5 text-sm">
        <span>Period</span>
        <select
          className={selectClass}
          value={range}
          onChange={(e) =>
            set(
              e.target.value === "custom"
                ? { range: "custom", from, to }
                : { range: e.target.value, from: null, to: null },
            )
          }
        >
          {ranges.map((r) => (
            <option key={r.value} value={r.value}>
              {r.label}
            </option>
          ))}
        </select>
      </label>
      {range === "custom" && (
        <span className="flex items-center gap-1.5 text-sm">
          <label className="sr-only" htmlFor="kpi-from">
            From
          </label>
          <input
            id="kpi-from"
            type="date"
            className={selectClass}
            defaultValue={from}
            max={to}
            onChange={(e) => e.target.value && set({ from: e.target.value })}
          />
          <span className="text-fg-subtle" aria-hidden>
            –
          </span>
          <label className="sr-only" htmlFor="kpi-to">
            To
          </label>
          <input
            id="kpi-to"
            type="date"
            className={selectClass}
            defaultValue={to}
            min={from}
            onChange={(e) => e.target.value && set({ to: e.target.value })}
          />
        </span>
      )}
      {workspaces.length > 1 && select("ws", "Workspace", workspaces, { project: null })}
      {select("project", "Project", projects)}
      {people.length > 1 && select("user", "Person", people)}
      {select("priority", "Priority", [
        { value: "URGENT", label: "Urgent" },
        { value: "HIGH", label: "High" },
        { value: "MEDIUM", label: "Medium" },
        { value: "LOW", label: "Low" },
      ])}
      {select(
        "label",
        "Label",
        labels.map((l) => ({ value: l, label: l })),
      )}
      {any && (
        <button
          type="button"
          className="text-accent-text text-sm hover:underline"
          onClick={() => set({ ws: null, project: null, user: null, priority: null, label: null })}
        >
          Clear filters
        </button>
      )}
      <span className="text-fg-subtle ml-auto text-xs" aria-live="polite">
        {pending ? "Updating…" : compareText}
      </span>
    </div>
  );
}

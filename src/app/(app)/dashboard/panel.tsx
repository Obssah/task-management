"use client";

import { useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";

/** A dashboard panel with a Chart / Table switch. Both views are rendered on the server. */
export function Panel({
  title,
  subtitle,
  chart,
  table,
}: {
  title: string;
  subtitle?: string;
  chart: ReactNode;
  table: ReactNode;
}) {
  const [showTable, setShowTable] = useState(false);
  return (
    <section className="bg-bg min-w-0 px-4 py-4 sm:px-6" aria-label={title}>
      <div className="mb-3 flex items-start justify-between gap-2">
        <div>
          <h2 className="text-sm font-medium">{title}</h2>
          {subtitle && <p className="text-fg-subtle text-xs">{subtitle}</p>}
        </div>
        <div
          role="group"
          aria-label="View"
          className="border-border flex rounded-md border p-0.5 text-xs"
        >
          {(["Chart", "Table"] as const).map((v) => (
            <button
              key={v}
              type="button"
              aria-pressed={(v === "Table") === showTable}
              onClick={() => setShowTable(v === "Table")}
              className={cn(
                "text-fg-muted rounded px-2 py-0.5",
                (v === "Table") === showTable && "bg-bg-hover text-fg font-medium",
              )}
            >
              {v}
            </button>
          ))}
        </div>
      </div>
      {showTable ? table : chart}
    </section>
  );
}

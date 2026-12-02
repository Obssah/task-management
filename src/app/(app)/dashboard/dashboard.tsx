"use client";

import { ArrowDownRight, ArrowUpRight, Info, Minus, TriangleAlert } from "lucide-react";
import { useState, type ReactNode } from "react";
import { BarChart } from "@/components/charts/bar-chart";
import { Avatar, PageHeader, SampleDataNotice } from "@/components/ui/misc";
import { userById } from "@/lib/sample/data";
import { kpis, throughput, workload, type Kpi } from "@/lib/sample/more";
import { cn } from "@/lib/utils";

const selectClass =
  "h-8 rounded-md border border-border-strong bg-bg-elevated px-2 text-sm text-fg focus-visible:border-accent";

export function Dashboard() {
  return (
    <div>
      <PageHeader title="Dashboard" meta="Product workspace" />
      <SampleDataNotice phase="phase 7" />
      {/* Filters: one row above the charts (date range, then dimensions). */}
      <div className="border-border flex flex-wrap items-center gap-2 border-b px-4 py-2 sm:px-6">
        <label className="text-fg-muted flex items-center gap-2 text-sm">
          Period
          <select className={selectClass} defaultValue="8w">
            <option value="4w">Last 4 weeks</option>
            <option value="8w">Last 8 weeks</option>
            <option value="q">This quarter</option>
          </select>
        </label>
        <label className="text-fg-muted flex items-center gap-2 text-sm">
          Workspace
          <select className={selectClass} defaultValue="w-product">
            <option value="w-product">Product</option>
            <option value="w-ops">Operations</option>
          </select>
        </label>
        <span className="text-fg-subtle text-xs">Compared with the previous 8 weeks</span>
      </div>

      <div className="border-border bg-border grid gap-px border-b sm:grid-cols-2 xl:grid-cols-4">
        {kpis.map((k) => (
          <KpiTile key={k.id} kpi={k} />
        ))}
      </div>

      <div className="bg-border grid gap-px lg:grid-cols-2">
        <Panel title="Tasks done per week">
          {(table) => (
            <BarChart
              data={throughput.map((t) => ({ label: t.week, value: t.done }))}
              title="Tasks done per week"
              unit="tasks"
              showTable={table}
            />
          )}
        </Panel>
        <Panel
          title="Workload this week"
          subtitle="Logged hours against each person’s scheduled hours"
        >
          {(table) => <Workload table={table} />}
        </Panel>
      </div>
    </div>
  );
}

function KpiTile({ kpi }: { kpi: Kpi }) {
  const Icon =
    kpi.better == null
      ? Minus
      : kpi.change.startsWith("−") || kpi.change.startsWith("-")
        ? ArrowDownRight
        : ArrowUpRight;
  return (
    <div className="bg-bg px-4 py-4 sm:px-6">
      <p className="text-fg-muted flex items-center gap-1.5 text-sm">
        {kpi.label}
        <span title={kpi.definition} className="text-fg-subtle">
          <Info className="size-3.5" aria-hidden />
          <span className="sr-only">Definition: {kpi.definition}</span>
        </span>
      </p>
      <p className="tabular mt-1 text-2xl font-semibold">{kpi.value}</p>
      <p className="mt-1 flex items-center gap-1 text-xs">
        <span
          className={cn(
            "inline-flex items-center gap-0.5 font-medium",
            kpi.better === true && "text-success",
            kpi.better === false && "text-danger",
            kpi.better == null && "text-fg-muted",
          )}
        >
          <Icon className="size-3.5" aria-hidden />
          {kpi.change}
        </span>
        <span className="text-fg-subtle">
          {kpi.better == null
            ? "from the previous period"
            : `${kpi.better ? "better" : "worse"} than ${kpi.previous}`}
        </span>
      </p>
    </div>
  );
}

function Panel({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: (table: boolean) => ReactNode;
}) {
  const [table, setTable] = useState(false);
  return (
    <section className="bg-bg px-4 py-4 sm:px-6" aria-label={title}>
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
              aria-pressed={(v === "Table") === table}
              onClick={() => setTable(v === "Table")}
              className={cn(
                "text-fg-muted rounded px-2 py-0.5",
                (v === "Table") === table && "bg-bg-hover text-fg font-medium",
              )}
            >
              {v}
            </button>
          ))}
        </div>
      </div>
      {children(table)}
    </section>
  );
}

function Workload({ table }: { table: boolean }) {
  const max = Math.max(...workload.map((w) => Math.max(w.loggedH, w.scheduledH)));
  if (table) {
    return (
      <table className="w-full text-sm">
        <thead>
          <tr className="border-border text-fg-subtle border-b text-xs">
            <th scope="col" className="py-2 text-left font-medium">
              Person
            </th>
            <th scope="col" className="py-2 text-right font-medium">
              Logged
            </th>
            <th scope="col" className="py-2 text-right font-medium">
              Scheduled
            </th>
          </tr>
        </thead>
        <tbody>
          {workload.map((w) => (
            <tr key={w.personId} className="border-border border-b">
              <th scope="row" className="text-fg-muted py-1.5 text-left font-normal">
                {userById(w.personId)?.name}
              </th>
              <td className="tabular py-1.5 text-right">{w.loggedH} h</td>
              <td className="tabular py-1.5 text-right">{w.scheduledH} h</td>
            </tr>
          ))}
        </tbody>
      </table>
    );
  }
  return (
    <ul className="space-y-3">
      {workload.map((w) => {
        const over = w.loggedH > w.scheduledH;
        return (
          <li
            key={w.personId}
            className="grid grid-cols-[minmax(0,140px)_1fr] items-center gap-3"
            title={`${w.loggedH} h logged of ${w.scheduledH} h scheduled`}
          >
            <span className="flex min-w-0 items-center gap-2 text-sm">
              <Avatar userId={w.personId} size="sm" />
              <span className="truncate">{userById(w.personId)?.name}</span>
            </span>
            <span className="flex items-center gap-2">
              <span className="relative h-3 flex-1">
                <span
                  className="bg-accent absolute inset-y-0 left-0 rounded-r"
                  style={{ width: `${(w.loggedH / max) * 100}%` }}
                />
                {/* Capacity marker. */}
                <span
                  className="bg-fg absolute -inset-y-1 w-0.5"
                  style={{ left: `${(w.scheduledH / max) * 100}%` }}
                  aria-hidden
                />
              </span>
              <span
                className={cn(
                  "tabular w-24 shrink-0 text-right text-xs",
                  over ? "text-warning font-medium" : "text-fg-muted",
                )}
              >
                {over && (
                  <TriangleAlert
                    className="mr-1 inline size-3.5"
                    aria-label="Over scheduled hours"
                  />
                )}
                {w.loggedH} / {w.scheduledH} h
              </span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}

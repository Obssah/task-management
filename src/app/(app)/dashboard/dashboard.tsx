import { ArrowDownRight, ArrowUpRight, Gauge, Info, Minus, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { BarChart } from "@/components/charts/bar-chart";
import { Heatmap } from "@/components/charts/heatmap";
import { HBars } from "@/components/charts/hbars";
import { LineChart } from "@/components/charts/line-chart";
import { PageHeader } from "@/components/ui/misc";
import { fmtDay, fmtDuration, fmtHours, fmtNum, fmtPct, fmtRange } from "@/lib/kpi-format";
import { cn } from "@/lib/utils";
import type { ExportRow, ScheduleRow } from "@/server/kpi/exports";
import { RANGES, type DashboardData, type KpiSet } from "@/server/kpi/report";
import { Filters } from "./filters";
import { Panel } from "./panel";
import { Reports } from "./reports";

type Better = "up" | "down" | "closer" | "none";

interface Tile {
  id: string;
  label: string;
  definition: string;
  value: (k: KpiSet) => number | null;
  show: (v: number | null) => string;
  better: Better;
  sub?: (k: KpiSet) => string;
  /** How to show the change. */
  delta: "points" | "relative";
}

const TILES: Tile[] = [
  {
    id: "completed",
    label: "Completed",
    definition: "Tasks moved to done in the period, credited to the accountable assignee.",
    value: (k) => k.completed,
    show: (v) => (v === null ? "–" : fmtNum(v)),
    better: "up",
    sub: (k) => `${fmtNum(k.throughputPerWeek)} a week`,
    delta: "relative",
  },
  {
    id: "completion",
    label: "Completion rate",
    definition: "Of the tasks due in the period: completed ÷ (completed + still open).",
    value: (k) => k.completionRate,
    show: (v) => fmtPct(v),
    better: "up",
    delta: "points",
  },
  {
    id: "ontime",
    label: "On time",
    definition: "Completed on or before the due date ÷ completed tasks that had a due date.",
    value: (k) => k.onTimeRate,
    show: (v) => fmtPct(v),
    better: "up",
    delta: "points",
  },
  {
    id: "cycle",
    label: "Cycle time",
    definition:
      "Median time from first In progress to Done. Below it: the same without time blocked or on hold.",
    value: (k) => k.cycleMedianMin,
    show: (v) => fmtDuration(v),
    better: "down",
    sub: (k) => `${fmtDuration(k.cycleActiveMedianMin)} without paused time`,
    delta: "relative",
  },
  {
    id: "lead",
    label: "Lead time",
    definition: "Median time from creating a task to Done.",
    value: (k) => k.leadMedianMin,
    show: (v) => fmtDuration(v),
    better: "down",
    delta: "relative",
  },
  {
    id: "reopen",
    label: "Reopened",
    definition: "Tasks moved out of Done in the period ÷ tasks completed in the period.",
    value: (k) => k.reopenRate,
    show: (v) => fmtPct(v),
    better: "down",
    delta: "points",
  },
  {
    id: "accuracy",
    label: "Estimate accuracy",
    definition:
      "Time logged ÷ baseline estimate, on completed tasks with both. 100% is spot on; above means over estimate.",
    value: (k) => k.estimateAccuracy,
    show: (v) => fmtPct(v),
    better: "closer",
    sub: (k) =>
      k.overrunRate === null
        ? "No estimates"
        : `${k.overrunCount} over estimate (${fmtPct(k.overrunRate)})`,
    delta: "points",
  },
  {
    id: "util",
    label: "Utilisation",
    definition:
      "Time logged ÷ scheduled working hours, leaving out holidays and leave. Shown for planning, not as a target.",
    value: (k) => k.utilisation,
    show: (v) => fmtPct(v),
    better: "none",
    sub: (k) => `${fmtHours(k.loggedMin)} of ${fmtHours(k.scheduledMin)}`,
    delta: "points",
  },
];

function change(t: Tile, now: number | null, before: number | null) {
  if (now === null || before === null) return null;
  const diff = now - before;
  // Changes that round to nothing are shown as no change, never as better or worse.
  const amount =
    t.delta === "points"
      ? Math.round(diff * 100)
      : before === 0
        ? diff
        : Math.round((diff / before) * 100);
  if (amount === 0 || Math.abs(diff) < 1e-9)
    return { text: "No change", good: null, up: false, flat: true };
  const sign = diff > 0 ? "+" : "−";
  const text =
    t.delta === "points"
      ? `${sign}${Math.abs(amount)} pts`
      : before === 0
        ? `${sign}${t.id === "completed" ? Math.abs(diff) : t.show(Math.abs(diff))}`
        : `${sign}${Math.abs(amount)}%`;
  let good: boolean | null = null;
  if (t.better === "up") good = diff > 0;
  else if (t.better === "down") good = diff < 0;
  else if (t.better === "closer") good = Math.abs(now - 1) < Math.abs(before - 1);
  return { text, good, up: diff > 0, flat: false };
}

function KpiTile({ t, d }: { t: Tile; d: DashboardData }) {
  const now = t.value(d.current);
  const before = t.value(d.before);
  const c = change(t, now, before);
  const Icon = !c || c.flat ? Minus : c.up ? ArrowUpRight : ArrowDownRight;
  return (
    <div className="bg-bg min-w-0 px-3 py-3 sm:px-6 sm:py-4" data-kpi={t.id}>
      <p className="text-fg-muted flex items-center gap-1.5 text-sm">
        {t.label}
        <span title={t.definition} className="text-fg-subtle">
          <Info className="size-3.5" aria-hidden />
          <span className="sr-only">Definition: {t.definition}</span>
        </span>
      </p>
      <p className="tabular mt-1 text-2xl font-semibold">{t.show(now)}</p>
      {t.sub && <p className="text-fg-muted tabular text-xs">{t.sub(d.current)}</p>}
      <p className="mt-1 flex flex-wrap items-center gap-1 text-xs">
        {c ? (
          <>
            <span
              className={cn(
                "inline-flex items-center gap-0.5 font-medium",
                c.good === true && "text-success",
                c.good === false && "text-danger",
                c.good === null && "text-fg-muted",
              )}
            >
              <Icon className="size-3.5" aria-hidden />
              {c.text}
              {c.good !== null && <span className="sr-only">({c.good ? "better" : "worse"})</span>}
            </span>
            <span className="text-fg-subtle">vs {t.show(before)}</span>
          </>
        ) : (
          <span className="text-fg-subtle">No previous period to compare</span>
        )}
      </p>
    </div>
  );
}

const CATEGORY: Record<string, string> = {
  NOT_STARTED: "Not started",
  ACTIVE: "In progress",
  REVIEW: "In review",
  PAUSED: "Blocked or on hold",
};

function Table({
  caption,
  head,
  rows,
}: {
  caption: string;
  head: string[];
  rows: (string | number)[][];
}) {
  return (
    <div className="max-h-80 overflow-auto">
      <table className="w-full text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-border text-fg-subtle border-b text-xs">
            {head.map((h, i) => (
              <th
                key={h}
                scope="col"
                className={cn("py-2 font-medium", i ? "text-right" : "text-left")}
              >
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-border border-b">
              {r.map((c, j) =>
                j === 0 ? (
                  <th key={j} scope="row" className="text-fg-muted py-1.5 text-left font-normal">
                    {c}
                  </th>
                ) : (
                  <td key={j} className="tabular py-1.5 text-right">
                    {c}
                  </td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const Empty = ({ children }: { children: string }) => (
  <p className="text-fg-subtle flex h-32 items-center justify-center text-sm">{children}</p>
);

export function Dashboard({
  d,
  exports,
  schedules,
  timezone,
}: {
  d: DashboardData;
  timezone: string;
  exports: ExportRow[];
  schedules: ScheduleRow[];
}) {
  const week = (w: string) => fmtDay(w);
  const anyDone = d.throughput.some((w) => w.count > 0);
  const params = {
    kind: "dashboard",
    filters: {
      scope: d.scope.kind,
      range: d.range,
      ...(d.range === "custom" ? { from: d.period.from, to: d.period.to } : {}),
      workspaceId: d.filters.workspaceId,
      projectId: d.filters.projectId,
      userId: d.filters.userId,
      priority: d.filters.priority,
      label: d.filters.label,
    },
  };
  const statusTotal = d.status.reduce((s, x) => s + x.count, 0);
  const timeTotal = d.timeByProject.reduce((s, x) => s + x.minutes, 0);

  return (
    <div>
      <PageHeader
        title="Dashboard"
        meta={`${d.scope.label} · ${fmtRange(d.period.from, d.period.to)}`}
        actions={
          <Link
            href="/scorecard"
            className="border-border-strong bg-bg-elevated hover:bg-bg-hover inline-flex h-8 items-center gap-1.5 rounded-md border px-3 text-sm font-medium"
          >
            <Gauge className="size-4" aria-hidden /> Scorecards
          </Link>
        }
      />
      <Filters
        scopes={d.scopes.map((s) => ({ value: s.kind, label: s.label }))}
        scope={d.scope.kind}
        ranges={RANGES.map(([value, label]) => ({ value, label }))}
        range={d.range}
        from={d.period.from}
        to={d.period.to}
        workspaces={d.options.workspaces.map((w) => ({ value: w.id, label: w.name }))}
        projects={d.options.projects.map((p) => ({ value: p.id, label: p.name }))}
        people={d.options.people.map((p) => ({ value: p.id, label: p.name }))}
        labels={d.options.labels}
        values={{
          ws: d.filters.workspaceId ?? "",
          project: d.filters.projectId ?? "",
          user: d.filters.userId ?? "",
          priority: d.filters.priority ?? "",
          label: d.filters.label ?? "",
        }}
        compareText={`Compared with ${fmtRange(d.previous.from, d.previous.to)} · as of ${new Intl.DateTimeFormat("en-GB", { timeZone: timezone, hour: "2-digit", minute: "2-digit" }).format(new Date(d.computedAt))}`}
      />
      {d.corrections > 0 && (
        <p className="border-border bg-warning-subtle text-fg flex items-center gap-2 border-b px-4 py-1.5 text-xs sm:px-6">
          <TriangleAlert className="text-warning size-3.5" aria-hidden />
          This period includes {d.corrections} correction{d.corrections === 1 ? "" : "s"} made after
          the days were closed (for example, time logged late).
        </p>
      )}

      <div className="border-border bg-border grid grid-cols-2 gap-px border-b xl:grid-cols-4">
        {TILES.map((t) => (
          <KpiTile key={t.id} t={t} d={d} />
        ))}
      </div>
      <div className="border-border text-fg-muted flex flex-wrap gap-x-6 gap-y-1 border-b px-4 py-2 text-xs sm:px-6">
        <span>
          Overdue now: <span className="text-fg tabular font-medium">{d.current.overdueOpen}</span>
        </span>
        <span>
          Blocked or on hold:{" "}
          <span className="text-fg tabular font-medium">{fmtDuration(d.current.pausedMin)}</span>{" "}
          <span className="text-fg-subtle">(vs {fmtDuration(d.before.pausedMin)})</span>
        </span>
      </div>

      <div className="bg-border grid gap-px lg:grid-cols-2">
        <Panel
          title="Burnup"
          subtitle="Work in scope and work done, day by day"
          chart={
            <LineChart
              title="Burnup"
              unit="tasks"
              labels={d.burnup.map((b) => fmtDay(b.day))}
              series={[
                {
                  name: "In scope",
                  color: "var(--series-1)",
                  values: d.burnup.map((b) => b.scope),
                },
                { name: "Done", color: "var(--series-2)", values: d.burnup.map((b) => b.done) },
              ]}
            />
          }
          table={
            <Table
              caption="Burnup"
              head={["Day", "In scope", "Done"]}
              rows={d.burnup.map((b) => [fmtDay(b.day), b.scope, b.done])}
            />
          }
        />
        <Panel
          title="Done per week"
          subtitle="Throughput"
          chart={
            anyDone ? (
              <BarChart
                title="Tasks done per week"
                unit="tasks"
                data={d.throughput.map((w) => ({ label: week(w.week), value: w.count }))}
              />
            ) : (
              <Empty>No tasks completed in this period.</Empty>
            )
          }
          table={
            <Table
              caption="Tasks done per week"
              head={["Week of", "Tasks done"]}
              rows={d.throughput.map((w) => [week(w.week), w.count])}
            />
          }
        />
        <Panel
          title="Velocity"
          subtitle="Baseline estimate of the work done each week, in hours"
          chart={
            d.velocity.some((v) => v.hours > 0) ? (
              <BarChart
                title="Velocity"
                unit="h"
                data={d.velocity.map((v) => ({ label: week(v.week), value: v.hours }))}
              />
            ) : (
              <Empty>No estimated work completed in this period.</Empty>
            )
          }
          table={
            <Table
              caption="Velocity"
              head={["Week of", "Estimated hours done"]}
              rows={d.velocity.map((v) => [week(v.week), v.hours])}
            />
          }
        />
        <Panel
          title="Open work by status"
          subtitle={`${statusTotal} open task${statusTotal === 1 ? "" : "s"} now`}
          chart={
            statusTotal ? (
              <HBars
                title="Open work by status"
                data={d.status.map((s) => ({
                  key: s.category,
                  label: CATEGORY[s.category] ?? s.category,
                  value: s.count,
                  detail: `${s.count} tasks · ${fmtPct(s.count / statusTotal)} of open work`,
                }))}
              />
            ) : (
              <Empty>No open work.</Empty>
            )
          }
          table={
            <Table
              caption="Open work by status"
              head={["Status", "Tasks", "Share"]}
              rows={d.status.map((s) => [
                CATEGORY[s.category] ?? s.category,
                s.count,
                statusTotal ? fmtPct(s.count / statusTotal) : "–",
              ])}
            />
          }
        />
        <Panel
          title="Overdue ageing"
          subtitle="Open tasks past their due date, by how long"
          chart={
            d.current.overdueOpen ? (
              <BarChart
                title="Overdue ageing"
                unit="tasks"
                data={d.ageing.map((a) => ({ label: a.label, value: a.count }))}
              />
            ) : (
              <Empty>Nothing is overdue.</Empty>
            )
          }
          table={
            <Table
              caption="Overdue ageing"
              head={["Overdue by", "Tasks"]}
              rows={d.ageing.map((a) => [a.label, a.count])}
            />
          }
        />
        <Panel
          title="Time by project"
          subtitle="Hours logged in the period"
          chart={
            timeTotal ? (
              <HBars
                title="Time by project"
                data={d.timeByProject.map((t) => ({
                  key: t.label,
                  label: t.label,
                  value: t.minutes,
                  display: fmtHours(t.minutes),
                  muted: t.restricted,
                  detail: t.restricted
                    ? "Time in workspaces you can’t see. Duration only."
                    : `${fmtPct(t.minutes / timeTotal)} of logged time`,
                }))}
              />
            ) : (
              <Empty>No time logged in this period.</Empty>
            )
          }
          table={
            <Table
              caption="Time by project"
              head={["Project", "Hours", "Share"]}
              rows={d.timeByProject.map((t) => [
                t.label,
                fmtHours(t.minutes),
                fmtPct(t.minutes / Math.max(1, timeTotal)),
              ])}
            />
          }
        />
        <Panel
          title="Workload"
          subtitle="Open tasks per person; the label shows estimated hours"
          chart={
            d.workload.length ? (
              <HBars
                title="Workload"
                data={d.workload.map((w) => ({
                  key: w.id,
                  label: w.name,
                  value: w.open,
                  display: `${w.open} · ${fmtHours(w.estimateMin)}`,
                  detail: `${w.open} open, ${w.overdue} overdue, ${fmtHours(w.estimateMin)} estimated`,
                }))}
              />
            ) : (
              <Empty>No open work assigned.</Empty>
            )
          }
          table={
            <Table
              caption="Workload"
              head={["Person", "Open", "Overdue", "Estimated"]}
              rows={d.workload.map((w) => [w.name, w.open, w.overdue, fmtHours(w.estimateMin)])}
            />
          }
        />
        <Panel
          title="Engagement"
          subtitle="Active days, comments and follow-up responses"
          chart={
            d.engagement.length ? (
              <Table
                caption="Engagement"
                head={["Person", "Active days", "Comments", "Follow-ups", "Median reply"]}
                rows={d.engagement.map((e) => [
                  e.name,
                  e.activeDays ?? "Off",
                  e.comments,
                  e.followUps ? `${e.answered} of ${e.followUps}` : "–",
                  fmtDuration(e.medianResponseMin),
                ])}
              />
            ) : (
              <Empty>No one in this scope.</Empty>
            )
          }
          table={
            <Table
              caption="Engagement"
              head={[
                "Person",
                "Active days",
                "Comments",
                "Follow-ups sent",
                "Answered",
                "Median reply",
              ]}
              rows={d.engagement.map((e) => [
                e.name,
                e.activeDays ?? "Off",
                e.comments,
                e.followUps,
                e.answered,
                fmtDuration(e.medianResponseMin),
              ])}
            />
          }
        />
      </div>
      <div className="bg-border border-border grid gap-px border-t">
        <Panel
          title="Workload heatmap"
          subtitle="Hours logged as a share of scheduled hours, per week"
          chart={
            d.heatmap.rows.length ? (
              <Heatmap
                title="Workload heatmap"
                columns={d.heatmap.weeks.map(week)}
                rows={d.heatmap.rows.map((r) => ({
                  id: r.id,
                  name: r.name,
                  cells: r.cells.map((c, i) => ({
                    label: `week of ${week(d.heatmap.weeks[i]!)}`,
                    ratio: c.scheduled ? c.logged / c.scheduled : null,
                    detail: c.scheduled
                      ? `${fmtHours(c.logged)} of ${fmtHours(c.scheduled)} (${fmtPct(c.logged / c.scheduled)})`
                      : `${fmtHours(c.logged)} logged; no working hours scheduled`,
                  })),
                }))}
              />
            ) : (
              <Empty>No one in this scope.</Empty>
            )
          }
          table={
            <Table
              caption="Workload heatmap"
              head={["Person", ...d.heatmap.weeks.map(week)]}
              rows={d.heatmap.rows.map((r) => [
                r.name,
                ...r.cells.map((c) => (c.scheduled ? fmtPct(c.logged / c.scheduled) : "–")),
              ])}
            />
          }
        />
        {d.peopleTotal > d.engagement.length && (
          <p className="bg-bg text-fg-subtle px-4 py-2 text-xs sm:px-6">
            Per-person views show {d.engagement.length} of {d.peopleTotal} people. Filter by person
            to see anyone else.
          </p>
        )}
        <Reports params={params} exports={exports} schedules={schedules} />
      </div>
    </div>
  );
}

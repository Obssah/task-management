"use client";

import { CalendarClock, Download, FileDown, Loader2, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import {
  createScheduleAction,
  deleteScheduleAction,
  requestExportAction,
} from "@/app/actions/reports";
import { Button } from "@/components/ui/button";
import { toast } from "@/lib/toast";
import type { ExportRow, ScheduleRow } from "@/server/kpi/exports";
import { selectClass } from "./filters";

const FORMATS = ["PDF", "XLSX", "CSV"] as const;

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });

/** Export now, recent exports, and scheduled reports (SPEC.md §9). */
export function Reports({
  params,
  exports: initial,
  schedules,
}: {
  params: unknown;
  exports: ExportRow[];
  schedules: ScheduleRow[];
}) {
  const router = useRouter();
  // Polled rows replace the server's list until the page re-renders with a newer one.
  const [polled, setPolled] = useState<{ base: ExportRow[]; rows: ExportRow[] } | null>(null);
  const rows = polled?.base === initial ? polled.rows : initial;
  const [format, setFormat] = useState<(typeof FORMATS)[number]>("PDF");
  const [busy, start] = useTransition();
  const [schedName, setSchedName] = useState("");
  const [cadence, setCadence] = useState<"WEEKLY" | "MONTHLY">("WEEKLY");
  const working = rows.some((r) => r.state === "QUEUED" || r.state === "RUNNING");

  // Poll while an export is being built; stop as soon as none is.
  useEffect(() => {
    if (!working) return;
    const t = setInterval(async () => {
      const res = await fetch("/api/exports", { cache: "no-store" });
      if (!res.ok) return;
      const body = (await res.json()) as { exports: ExportRow[] };
      setPolled({ base: initial, rows: body.exports });
    }, 1500);
    return () => clearInterval(t);
  }, [working, initial]);

  const exportNow = () =>
    start(async () => {
      const r = await requestExportAction(format, params);
      if (!r.ok) return void toast.error(r.error);
      toast.success(`Building your ${format} export…`);
      router.refresh();
    });
  const schedule = () =>
    start(async () => {
      const r = await createScheduleAction({ name: schedName, format, cadence, params });
      if (!r.ok) return void toast.error(r.error);
      setSchedName("");
      toast.success("Scheduled. You’ll get a download link in your inbox.");
      router.refresh();
    });
  const unschedule = (id: string) =>
    start(async () => {
      const r = await deleteScheduleAction(id);
      if (!r.ok) return void toast.error(r.error);
      router.refresh();
    });

  return (
    <section aria-labelledby="reports-h" className="bg-bg px-4 py-4 sm:px-6">
      <h2 id="reports-h" className="text-sm font-medium">
        Export and schedule
      </h2>
      <p className="text-fg-subtle text-xs">
        Exports use these filters and your access when the file is built. Links work for {7} days.
      </p>
      <div className="mt-3 flex flex-wrap items-end gap-2">
        <label className="text-fg-muted flex items-center gap-1.5 text-sm">
          <span>Format</span>
          <select
            className={selectClass}
            value={format}
            onChange={(e) => setFormat(e.target.value as (typeof FORMATS)[number])}
          >
            {FORMATS.map((f) => (
              <option key={f}>{f}</option>
            ))}
          </select>
        </label>
        <Button size="sm" variant="primary" onClick={exportNow} disabled={busy}>
          <FileDown className="size-4" aria-hidden /> Export
        </Button>
      </div>

      <div className="mt-4 grid gap-6 lg:grid-cols-2">
        <div>
          <h3 className="text-fg-muted mb-2 text-xs font-medium tracking-wide uppercase">
            Recent exports
          </h3>
          {rows.length === 0 ? (
            <p className="text-fg-subtle text-sm">No exports yet.</p>
          ) : (
            <ul className="divide-border divide-y text-sm" aria-live="polite">
              {rows.map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-3 py-1.5">
                  <span className="min-w-0">
                    <span className="block truncate">{r.name}</span>
                    <span className="text-fg-subtle text-xs">
                      {r.format} · {when(r.createdAt)}
                      {r.scheduled && " · scheduled"}
                    </span>
                  </span>
                  {r.state === "DONE" ? (
                    <a
                      href={`/api/exports/${r.id}`}
                      className="text-accent-text inline-flex shrink-0 items-center gap-1 hover:underline"
                    >
                      <Download className="size-4" aria-hidden /> Download
                    </a>
                  ) : r.state === "FAILED" ? (
                    <span className="text-danger shrink-0 text-xs">{r.error ?? "Failed"}</span>
                  ) : r.state === "EXPIRED" ? (
                    <span className="text-fg-subtle shrink-0 text-xs">Expired</span>
                  ) : (
                    <span className="text-fg-muted inline-flex shrink-0 items-center gap-1 text-xs">
                      <Loader2 className="size-3.5 animate-spin" aria-hidden /> Building…
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
        <div>
          <h3 className="text-fg-muted mb-2 text-xs font-medium tracking-wide uppercase">
            Scheduled reports
          </h3>
          {schedules.length > 0 && (
            <ul className="divide-border mb-3 divide-y text-sm">
              {schedules.map((s) => (
                <li key={s.id} className="flex items-center justify-between gap-3 py-1.5">
                  <span className="min-w-0">
                    <span className="block truncate">{s.name}</span>
                    <span className="text-fg-subtle text-xs">
                      {s.cadence === "WEEKLY" ? "Every Monday" : "On the 1st of each month"} ·{" "}
                      {s.format} · next {when(s.nextRunAt)}
                    </span>
                  </span>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Stop “${s.name}”`}
                    onClick={() => unschedule(s.id)}
                    disabled={busy}
                  >
                    <Trash2 className="size-4" aria-hidden />
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              schedule();
            }}
          >
            <label className="text-fg-muted flex flex-col gap-1 text-xs">
              Name
              <input
                className={`${selectClass} w-48`}
                value={schedName}
                onChange={(e) => setSchedName(e.target.value)}
                placeholder="Weekly team summary"
                maxLength={80}
                required
              />
            </label>
            <label className="text-fg-muted flex flex-col gap-1 text-xs">
              How often
              <select
                className={selectClass}
                value={cadence}
                onChange={(e) => setCadence(e.target.value as "WEEKLY" | "MONTHLY")}
              >
                <option value="WEEKLY">Weekly (Mondays)</option>
                <option value="MONTHLY">Monthly (1st)</option>
              </select>
            </label>
            <Button size="sm" variant="secondary" type="submit" disabled={busy}>
              <CalendarClock className="size-4" aria-hidden /> Schedule {format}
            </Button>
          </form>
          <p className="text-fg-subtle mt-2 text-xs">
            Runs at 07:00 in the organisation’s timezone with the period relative to that day.
          </p>
        </div>
      </div>
    </section>
  );
}

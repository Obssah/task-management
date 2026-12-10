/**
 * Report exports and scheduled reports (SPEC.md §9).
 *
 * An export is a background job: the request is audited, the worker builds the file with the
 * requester's access as it is when the job runs, and the file can be downloaded by that person
 * only, until the link expires (7 days; the file is then erased). Downloads are audited too.
 *
 * A scheduled report is a saved dashboard (scope, relative period, filters) and a format; the
 * worker runs it weekly or monthly in the organisation's timezone and sends the person a
 * download link in their inbox (and by email once an email provider is set up).
 */
import type { ExportFormat, PrismaClient, ReportCadence } from "@prisma/client";
import { COMPONENT_LABEL, SCORE_COMPONENTS } from "@/lib/domain/kpi";
import { pdf, type PdfSection } from "@/lib/pdf";
import { localDate } from "@/lib/domain/timer";
import { addDays, atLocal } from "@/lib/domain/working-time";
import { csv, xlsx } from "@/lib/xlsx";
import { attendanceExport, MONTH } from "../attendance/export";
import { recordEvent } from "../audit";
import { loadCurrentUser, type CurrentUser } from "../current-user";
import { prisma } from "../db";
import { notify } from "../notifications/enqueue";
import {
  getDashboard,
  RANGES,
  type DashboardData,
  type KpiSet,
  type ReportFilters,
} from "./report";
import { getScorecard, type ScorecardView } from "./scorecard";

export const EXPORT_TTL_DAYS = 7;
const FORMATS: readonly ExportFormat[] = ["CSV", "XLSX", "PDF"];
const MAX_PENDING = 5;

export type ExportKind = "dashboard" | "scorecard" | "attendance";
export interface ExportParams {
  kind: ExportKind;
  filters?: ReportFilters;
  /** Scorecard subject. */
  userId?: string;
  /** §15.7 the attendance month, YYYY-MM. */
  month?: string;
}

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

const str = (v: unknown) => (typeof v === "string" && v.length <= 64 ? v : null);

/** Keep only the filter keys reports understand, as short strings. */
export function cleanParams(raw: unknown): ExportParams | null {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  if (o.kind === "attendance")
    return typeof o.month === "string" && MONTH.test(o.month)
      ? { kind: "attendance", month: o.month }
      : null;
  const kind = o.kind === "scorecard" ? "scorecard" : o.kind === "dashboard" ? "dashboard" : null;
  if (!kind) return null;
  if (kind === "scorecard") return { kind, userId: str(o.userId) ?? undefined };
  const f = (o.filters && typeof o.filters === "object" ? o.filters : {}) as Record<
    string,
    unknown
  >;
  const filters: ReportFilters = {};
  for (const k of [
    "scope",
    "range",
    "from",
    "to",
    "workspaceId",
    "projectId",
    "userId",
    "priority",
    "label",
  ] as const) {
    const v = str(f[k]);
    if (v) filters[k] = v;
  }
  return { kind, filters };
}

export async function requestExport(
  viewer: CurrentUser,
  format: string,
  rawParams: unknown,
): Promise<Result<{ id: string }>> {
  if (viewer.orgRole === "GUEST")
    return { ok: false, error: "Reports aren’t available to guests." };
  if (!FORMATS.includes(format as ExportFormat))
    return { ok: false, error: "Pick CSV, XLSX or PDF." };
  const params = cleanParams(rawParams);
  if (!params) return { ok: false, error: "Unknown report." };
  // §15.7: the attendance export is for Admins, and only where attendance is switched on.
  if (params.kind === "attendance" && !(await attendanceExport(viewer, params.month!)))
    return { ok: false, error: "Unknown report." };
  const pending = await prisma.exportJob.count({
    where: { userId: viewer.id, state: { in: ["QUEUED", "RUNNING"] } },
  });
  if (pending >= MAX_PENDING)
    return {
      ok: false,
      error: "You have several exports in progress. Try again when they finish.",
    };
  const job = await prisma.$transaction(async (tx) => {
    const j = await tx.exportJob.create({
      data: {
        orgId: viewer.orgId,
        userId: viewer.id,
        format: format as ExportFormat,
        params: params as object,
      },
    });
    await recordEvent(tx, {
      orgId: viewer.orgId,
      actorId: viewer.id,
      action: "report.export",
      entityType: "export",
      entityId: j.id,
      changes: { format, ...params } as object,
      source: "WEB",
    });
    return j;
  });
  return { ok: true, id: job.id };
}

const NAME: Record<ExportKind, string> = {
  dashboard: "Dashboard",
  scorecard: "Scorecard",
  attendance: "Attendance",
};

export interface ExportRow {
  id: string;
  kind: ExportKind;
  name: string;
  format: ExportFormat;
  state: "QUEUED" | "RUNNING" | "DONE" | "FAILED" | "EXPIRED";
  error: string | null;
  createdAt: string;
  expiresAt: string | null;
  scheduled: boolean;
}

export async function listExports(viewer: CurrentUser, now = new Date()): Promise<ExportRow[]> {
  const rows = await prisma.exportJob.findMany({
    where: { userId: viewer.id },
    orderBy: { createdAt: "desc" },
    take: 10,
    select: {
      id: true,
      format: true,
      state: true,
      error: true,
      createdAt: true,
      expiresAt: true,
      fileName: true,
      params: true,
      scheduleId: true,
    },
  });
  return rows.map((r) => ({
    id: r.id,
    kind: cleanParams(r.params)?.kind ?? "dashboard",
    name: r.fileName ?? NAME[cleanParams(r.params)?.kind ?? "dashboard"],
    format: r.format,
    state: r.state === "DONE" && r.expiresAt && r.expiresAt <= now ? "EXPIRED" : r.state,
    error: r.error,
    createdAt: r.createdAt.toISOString(),
    expiresAt: r.expiresAt?.toISOString() ?? null,
    scheduled: !!r.scheduleId,
  }));
}

/** The file, for its owner only, while the link is valid. Audited. */
export async function downloadExport(viewer: CurrentUser, id: string, now = new Date()) {
  const job = await prisma.exportJob.findFirst({ where: { id, userId: viewer.id } });
  if (!job) return { status: 404 as const };
  if (job.state !== "DONE" || !job.data || !job.expiresAt || job.expiresAt <= now)
    return { status: 410 as const };
  await prisma.$transaction((tx) =>
    recordEvent(tx, {
      orgId: viewer.orgId,
      actorId: viewer.id,
      action: "report.download",
      entityType: "export",
      entityId: job.id,
      changes: { format: job.format, file: job.fileName },
      source: "WEB",
    }),
  );
  return { status: 200 as const, job };
}

export const CONTENT_TYPE: Record<ExportFormat, string> = {
  CSV: "text/csv; charset=utf-8",
  XLSX: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  PDF: "application/pdf",
};

// --- Building files --------------------------------------------------------------------------

const pct = (r: number | null) => (r === null ? "–" : `${Math.round(r * 100)}%`);
const hours = (min: number | null) => (min === null ? "–" : `${Math.round(min / 6) / 10} h`);
const days = (min: number | null) => (min === null ? "–" : `${Math.round(min / 144) / 10} d`);

const KPI_ROWS: [string, (k: KpiSet) => string | number][] = [
  ["Completed", (k) => k.completed],
  ["Completion rate", (k) => pct(k.completionRate)],
  ["On-time rate", (k) => pct(k.onTimeRate)],
  ["Cycle time (median)", (k) => days(k.cycleMedianMin)],
  ["Cycle time without paused (median)", (k) => days(k.cycleActiveMedianMin)],
  ["Lead time (median)", (k) => days(k.leadMedianMin)],
  ["Reopen rate", (k) => pct(k.reopenRate)],
  ["Throughput per week", (k) => Math.round(k.throughputPerWeek * 10) / 10],
  ["Estimate accuracy (logged / baseline)", (k) => pct(k.estimateAccuracy)],
  ["Over estimate", (k) => `${k.overrunCount} (${pct(k.overrunRate)})`],
  ["Utilisation", (k) => pct(k.utilisation)],
  ["Logged", (k) => hours(k.loggedMin)],
  ["Scheduled", (k) => hours(k.scheduledMin)],
  ["Blocked or on hold", (k) => hours(k.pausedMin)],
];

const CATEGORY: Record<string, string> = {
  NOT_STARTED: "Not started",
  ACTIVE: "In progress",
  REVIEW: "In review",
  PAUSED: "Blocked or on hold",
};

export function dashboardSections(d: DashboardData): PdfSection[] {
  const s: PdfSection[] = [
    {
      heading: "Summary",
      header: true,
      note: d.corrections
        ? `Includes ${d.corrections} correction${d.corrections === 1 ? "" : "s"} made after days were closed.`
        : undefined,
      rows: [
        ["Measure", `${d.period.from} to ${d.period.to}`, `${d.previous.from} to ${d.previous.to}`],
        ...KPI_ROWS.map(([label, get]) => [label, get(d.current), get(d.before)]),
        ["Overdue now", d.current.overdueOpen, null],
      ],
    },
    {
      heading: "Done per week",
      header: true,
      rows: [
        ["Week of", "Tasks done", "Baseline hours done"],
        ...d.throughput.map((w, i) => [w.week, w.count, d.velocity[i]?.hours ?? 0]),
      ],
    },
    {
      heading: "Open work by status",
      header: true,
      rows: [
        ["Status", "Tasks"],
        ...d.status.map((x) => [CATEGORY[x.category] ?? x.category, x.count]),
      ],
    },
    {
      heading: "Overdue ageing",
      header: true,
      rows: [["Overdue by", "Tasks"], ...d.ageing.map((a) => [a.label, a.count])],
    },
    {
      heading: "Workload",
      header: true,
      rows: [
        ["Person", "Open tasks", "Overdue", "Estimated hours"],
        ...d.workload.map((w) => [w.name, w.open, w.overdue, hours(w.estimateMin)]),
      ],
    },
    {
      heading: "Time by project",
      header: true,
      rows: [["Project", "Hours"], ...d.timeByProject.map((t) => [t.label, hours(t.minutes)])],
    },
    {
      heading: "Engagement",
      header: true,
      rows: [
        ["Person", "Active days", "Comments", "Follow-ups answered", "Median response"],
        ...d.engagement.map((e) => [
          e.name,
          e.activeDays ?? "–",
          e.comments,
          e.followUps ? `${e.answered} of ${e.followUps}` : "–",
          e.medianResponseMin === null ? "–" : hours(e.medianResponseMin),
        ]),
      ],
    },
  ];
  return s;
}

export function scorecardSections(v: ScorecardView): PdfSection[] {
  return [
    {
      heading: "Score by month",
      header: true,
      note: `Weighted mix of ${SCORE_COMPONENTS.map((k) => COMPONENT_LABEL[k].toLowerCase()).join(", ")}. Shown from ${v.minSample} completed tasks a month.`,
      rows: [
        ["Month", "Score", "Completed", ...SCORE_COMPONENTS.map((k) => COMPONENT_LABEL[k])],
        ...v.months.map((m) => [
          m.month,
          m.score.shown ? m.score.score : "Not enough data",
          m.completed,
          ...SCORE_COMPONENTS.map((k) =>
            m.score.shown && m.score.parts[k] !== null ? Math.round(m.score.parts[k]!) : "–",
          ),
        ]),
      ],
    },
    {
      heading: "Context notes",
      header: true,
      rows: [["Month", "Note", "By"], ...v.notes.map((n) => [n.period, n.body, n.author])],
    },
  ];
}

function flatten(title: string, subtitle: string, sections: PdfSection[]) {
  const rows: (string | number | null)[][] = [[title], [subtitle], []];
  for (const s of sections) {
    rows.push([s.heading]);
    if (s.note) rows.push([s.note]);
    rows.push(...s.rows, []);
  }
  return rows;
}

function render(format: ExportFormat, title: string, subtitle: string, sections: PdfSection[]) {
  if (format === "PDF") return pdf({ title, subtitle, sections });
  const rows = flatten(title, subtitle, sections);
  return format === "XLSX" ? xlsx(title, rows) : Buffer.from(csv(rows), "utf8");
}

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

/** Build one job's file, with the requester's access now. */
export async function buildExport(
  user: CurrentUser,
  format: ExportFormat,
  params: ExportParams,
  now: Date,
): Promise<{ fileName: string; data: Buffer } | null> {
  const ext = format.toLowerCase();
  if (params.kind === "attendance") {
    const a = await attendanceExport(user, params.month ?? "");
    if (!a) return null;
    return {
      fileName: `attendance-${params.month}.${ext}`,
      data: render(format, a.title, a.subtitle, a.sections),
    };
  }
  if (params.kind === "scorecard") {
    const v = await getScorecard(user, params.userId ?? null, now);
    if (!v) return null;
    const title = `Scorecard: ${v.person.name}`;
    const subtitle = `${v.months[0]!.month} to ${v.months.at(-1)!.month} · work in workspaces ${v.self ? "you are in" : "the requester can see"}`;
    return {
      fileName: `scorecard-${slug(v.person.name)}-${v.months.at(-1)!.month}.${ext}`,
      data: render(format, title, subtitle, scorecardSections(v)),
    };
  }
  const d = await getDashboard(user, params.filters ?? {}, now);
  if (!d) return null;
  const filters = [
    d.options.workspaces.find((w) => w.id === d.filters.workspaceId)?.name,
    d.options.projects.find((p) => p.id === d.filters.projectId)?.name,
    d.options.people.find((p) => p.id === d.filters.userId)?.name,
    d.filters.priority && `${d.filters.priority.toLowerCase()} priority`,
    d.filters.label && `label “${d.filters.label}”`,
  ].filter(Boolean);
  const title = `Dashboard: ${d.scope.label}`;
  const subtitle = `${d.period.from} to ${d.period.to}, compared with ${d.previous.from} to ${d.previous.to}${filters.length ? ` · ${filters.join(", ")}` : ""}`;
  return {
    fileName: `dashboard-${slug(d.scope.label)}-${d.period.to}.${ext}`,
    data: render(format, title, subtitle, dashboardSections(d)),
  };
}

/** Worker: build queued exports, erase expired files. Each job is claimed once. */
export async function runExports(db: PrismaClient = prisma, now = new Date()) {
  await db.exportJob.updateMany({
    where: { state: "DONE", expiresAt: { lte: now }, data: { not: null } },
    data: { data: null },
  });
  // A job left RUNNING by a stopped worker is retried after 10 minutes.
  await db.exportJob.updateMany({
    where: { state: "RUNNING", createdAt: { lt: new Date(now.getTime() - 10 * 60_000) } },
    data: { state: "QUEUED" },
  });
  const queued = await db.exportJob.findMany({
    where: { state: "QUEUED" },
    orderBy: { createdAt: "asc" },
    take: 5,
  });
  let done = 0;
  for (const job of queued) {
    const claimed = await db.exportJob.updateMany({
      where: { id: job.id, state: "QUEUED" },
      data: { state: "RUNNING" },
    });
    if (!claimed.count) continue;
    try {
      const user = await loadCurrentUser(job.userId);
      const params = cleanParams(job.params);
      const file = user && params ? await buildExport(user, job.format, params, now) : null;
      if (!file) {
        await db.exportJob.update({
          where: { id: job.id },
          data: {
            state: "FAILED",
            error: "This report is no longer available to you.",
            finishedAt: now,
          },
        });
        continue;
      }
      const expiresAt = new Date(now.getTime() + EXPORT_TTL_DAYS * 86_400_000);
      await db.$transaction(async (tx) => {
        await tx.exportJob.update({
          where: { id: job.id },
          data: {
            state: "DONE",
            fileName: file.fileName,
            data: new Uint8Array(file.data),
            expiresAt,
            finishedAt: now,
          },
        });
        if (job.scheduleId)
          await notify(tx, {
            orgId: job.orgId,
            kind: "report_ready",
            recipients: [job.userId],
            title: `Your scheduled report is ready: ${file.fileName}`,
            body: `Download it within ${EXPORT_TTL_DAYS} days.`,
            url: `/api/exports/${job.id}`,
          });
      });
      done++;
    } catch (err) {
      console.error(
        JSON.stringify({ level: "error", msg: "export failed", job: job.id, err: String(err) }),
      );
      await db.exportJob.update({
        where: { id: job.id },
        data: { state: "FAILED", error: "The export failed. Try again.", finishedAt: now },
      });
    }
  }
  return done;
}

// --- Scheduled reports -----------------------------------------------------------------------

const RUN_AT_MIN = 7 * 60;

/** Next run: Monday (weekly) or the 1st (monthly) at 07:00 in the organisation's timezone. */
export function nextRun(cadence: ReportCadence, tz: string, after: Date): Date {
  const today = localDate(after, tz);
  let d: string;
  if (cadence === "WEEKLY") {
    const dow = new Date(`${today}T12:00:00Z`).getUTCDay();
    d = addDays(today, (8 - dow) % 7 || 7);
    // Still this Monday morning? Run today.
    if (dow === 1 && atLocal(today, RUN_AT_MIN, tz) > after) d = today;
  } else {
    const [y, m] = today.split("-").map(Number) as [number, number];
    d = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);
    if (today.endsWith("-01") && atLocal(today, RUN_AT_MIN, tz) > after) d = today;
  }
  return atLocal(d, RUN_AT_MIN, tz);
}

export interface ScheduleRow {
  id: string;
  name: string;
  format: ExportFormat;
  cadence: ReportCadence;
  nextRunAt: string;
  lastRunAt: string | null;
}

export async function listSchedules(viewer: CurrentUser): Promise<ScheduleRow[]> {
  const rows = await prisma.reportSchedule.findMany({
    where: { userId: viewer.id },
    orderBy: { createdAt: "asc" },
  });
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    format: r.format,
    cadence: r.cadence,
    nextRunAt: r.nextRunAt.toISOString(),
    lastRunAt: r.lastRunAt?.toISOString() ?? null,
  }));
}

export async function createSchedule(
  viewer: CurrentUser,
  input: { name: string; format: string; cadence: string; params: unknown },
  now = new Date(),
): Promise<Result<{ id: string }>> {
  if (viewer.orgRole === "GUEST")
    return { ok: false, error: "Reports aren’t available to guests." };
  const name = input.name.trim().slice(0, 80);
  if (!name) return { ok: false, error: "Give the report a name." };
  if (!FORMATS.includes(input.format as ExportFormat))
    return { ok: false, error: "Pick CSV, XLSX or PDF." };
  if (input.cadence !== "WEEKLY" && input.cadence !== "MONTHLY")
    return { ok: false, error: "Pick weekly or monthly." };
  const params = cleanParams(input.params);
  if (!params) return { ok: false, error: "Unknown report." };
  // A schedule repeats, so it keeps a relative period, never fixed dates.
  if (params.filters) {
    delete params.filters.from;
    delete params.filters.to;
    if (!RANGES.some(([k]) => k === params.filters!.range) || params.filters.range === "custom")
      params.filters.range = input.cadence === "WEEKLY" ? "4w" : "month";
  }
  if ((await prisma.reportSchedule.count({ where: { userId: viewer.id } })) >= 10)
    return { ok: false, error: "You can keep up to 10 scheduled reports." };
  const org = await prisma.organization.findUniqueOrThrow({
    where: { id: viewer.orgId },
    select: { timezone: true },
  });
  const s = await prisma.$transaction(async (tx) => {
    const row = await tx.reportSchedule.create({
      data: {
        orgId: viewer.orgId,
        userId: viewer.id,
        name,
        format: input.format as ExportFormat,
        cadence: input.cadence as ReportCadence,
        params: params as object,
        nextRunAt: nextRun(input.cadence as ReportCadence, org.timezone || "UTC", now),
      },
    });
    await recordEvent(tx, {
      orgId: viewer.orgId,
      actorId: viewer.id,
      action: "report.schedule",
      entityType: "report_schedule",
      entityId: row.id,
      changes: { name, format: input.format, cadence: input.cadence, ...params } as object,
      source: "WEB",
    });
    return row;
  });
  return { ok: true, id: s.id };
}

export async function deleteSchedule(viewer: CurrentUser, id: string): Promise<Result> {
  const s = await prisma.reportSchedule.findFirst({ where: { id, userId: viewer.id } });
  if (!s) return { ok: false, error: "That scheduled report no longer exists." };
  await prisma.$transaction(async (tx) => {
    await tx.reportSchedule.delete({ where: { id } });
    await recordEvent(tx, {
      orgId: viewer.orgId,
      actorId: viewer.id,
      action: "report.unschedule",
      entityType: "report_schedule",
      entityId: id,
      changes: { name: s.name },
      source: "WEB",
    });
  });
  return { ok: true };
}

/** Worker: queue an export for every schedule that is due, and move it to its next run. */
export async function runReportSchedules(db: PrismaClient = prisma, now = new Date()) {
  const due = await db.reportSchedule.findMany({ where: { nextRunAt: { lte: now } }, take: 50 });
  let queued = 0;
  for (const s of due) {
    const org = await db.organization.findUnique({
      where: { id: s.orgId },
      select: { timezone: true },
    });
    const next = nextRun(s.cadence, org?.timezone || "UTC", now);
    // Claim by moving the schedule on; a second worker sees it already moved.
    const moved = await db.reportSchedule.updateMany({
      where: { id: s.id, nextRunAt: s.nextRunAt },
      data: { nextRunAt: next, lastRunAt: now },
    });
    if (!moved.count) continue;
    await db.exportJob.create({
      data: {
        orgId: s.orgId,
        userId: s.userId,
        scheduleId: s.id,
        format: s.format,
        params: s.params as object,
      },
    });
    queued++;
  }
  return queued;
}

/**
 * The dashboard (SPEC.md §9): KPIs with the previous period beside them, and the charts, for
 * one scope (see scope.ts) and the filters a person picked. Everything here is an aggregate;
 * no task titles are returned. Closed days come from the nightly snapshot (facts.ts); newer
 * days and open-work views (status distribution, ageing, workload) are computed live.
 */
import { createHash } from "node:crypto";
import { Prisma, type Priority } from "@prisma/client";
import {
  AGEING,
  daysIn,
  delivery,
  perWeek,
  previousPeriod,
  rate,
  scheduledMinutes,
  weekOf,
  type DeliveryKpis,
  type Period,
} from "@/lib/domain/kpi";
import { localDate } from "@/lib/domain/timer";
import { addDays } from "@/lib/domain/working-time";
import { cacheGet, cacheSet } from "../cache";
import { prisma } from "../db";
import type { CurrentUser } from "../session";
import {
  dayWindow,
  liveTaskFacts,
  liveTimeFacts,
  type LiveTaskFact,
  type LiveTimeFact,
} from "./facts";
import { resolveScope, scopePeople, type KpiScope } from "./scope";

export interface ReportFilters {
  scope?: string | null;
  range?: string | null;
  from?: string | null;
  to?: string | null;
  workspaceId?: string | null;
  projectId?: string | null;
  userId?: string | null;
  priority?: string | null;
  label?: string | null;
}

export const RANGES = [
  ["4w", "Last 4 weeks"],
  ["8w", "Last 8 weeks"],
  ["12w", "Last 12 weeks"],
  ["month", "This month"],
  ["quarter", "This quarter"],
  ["custom", "Custom"],
] as const;

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const PRIORITIES: readonly Priority[] = ["URGENT", "HIGH", "MEDIUM", "LOW"];
/** Longest custom period, so a request can't ask for decades. */
const MAX_DAYS = 731;
/** Per-person lists show at most this many people; filter by person for the rest. */
export const PEOPLE_LIMIT = 50;

export function periodFor(f: ReportFilters, today: string): { range: string; period: Period } {
  const range = RANGES.some(([k]) => k === f.range) ? f.range! : "8w";
  if (range === "custom" && f.from && f.to && DATE.test(f.from) && DATE.test(f.to)) {
    const [from, to] = f.from <= f.to ? [f.from, f.to] : [f.to, f.from];
    const capped = daysIn({ from, to }) > MAX_DAYS ? addDays(to, -MAX_DAYS + 1) : from;
    return { range, period: { from: capped, to } };
  }
  if (range === "month") return { range, period: { from: `${today.slice(0, 7)}-01`, to: today } };
  if (range === "quarter") {
    const m = Math.floor((Number(today.slice(5, 7)) - 1) / 3) * 3 + 1;
    return {
      range,
      period: { from: `${today.slice(0, 4)}-${String(m).padStart(2, "0")}-01`, to: today },
    };
  }
  const weeks = range === "4w" ? 4 : range === "12w" ? 12 : 8;
  return {
    range: range === "custom" ? "8w" : range,
    period: { from: addDays(today, -weeks * 7 + 1), to: today },
  };
}

/** Filters checked against the scope; anything outside it is dropped, never trusted. */
export interface Applied {
  workspaceIds: string[];
  userIds: string[] | null;
  projectId: string | null;
  priority: Priority | null;
  label: string | null;
}

/** SQL conditions on tasks `t` joined to projects `p`. */
export function taskConds(a: Applied): Prisma.Sql {
  const c: Prisma.Sql[] = [
    Prisma.sql`p.workspace_id = any(${a.workspaceIds}::uuid[])`,
    Prisma.sql`t.deleted_at is null`,
    Prisma.sql`p.archived_at is null`,
  ];
  if (a.userIds) c.push(Prisma.sql`t.accountable_assignee_id = any(${a.userIds}::uuid[])`);
  if (a.projectId) c.push(Prisma.sql`t.project_id = ${a.projectId}::uuid`);
  if (a.priority) c.push(Prisma.sql`t.priority = ${a.priority}::"Priority"`);
  if (a.label)
    c.push(Prisma.sql`exists (select 1 from task_labels tl join labels l on l.id = tl.label_id
                              where tl.task_id = t.id and l.name = ${a.label})`);
  return Prisma.join(c, " and ");
}

function factMatches(
  a: Applied,
  f: Pick<LiveTaskFact, "workspaceId" | "userId" | "projectId" | "priority" | "labels">,
) {
  return (
    a.workspaceIds.includes(f.workspaceId) &&
    (!a.userIds || (f.userId !== null && a.userIds.includes(f.userId))) &&
    (!a.projectId || f.projectId === a.projectId) &&
    (!a.priority || f.priority === a.priority) &&
    (!a.label || f.labels.includes(a.label))
  );
}

/** Closed days read the snapshot; the rest are computed now. */
export async function taskFacts(orgId: string, tz: string, a: Applied, p: Period, now: Date) {
  const closed = new Set(
    (
      await prisma.kpiSnapshotDay.findMany({
        where: { orgId, day: { gte: p.from, lte: p.to } },
        select: { day: true },
      })
    ).map((d) => d.day),
  );
  const snap = closed.size
    ? await prisma.kpiTaskFact.findMany({
        where: {
          orgId,
          day: { in: [...closed] },
          supersededAt: null,
          workspaceId: { in: a.workspaceIds },
          ...(a.userIds ? { userId: { in: a.userIds } } : {}),
          ...(a.projectId ? { projectId: a.projectId } : {}),
          ...(a.priority ? { priority: a.priority } : {}),
          ...(a.label ? { labels: { has: a.label } } : {}),
        },
      })
    : [];
  const open: string[] = [];
  for (let d = p.from; d <= p.to; d = addDays(d, 1)) if (!closed.has(d)) open.push(d);
  const live = open.length
    ? (await liveTaskFacts(prisma, orgId, tz, open[0]!, open.at(-1)!, now)).filter(
        (f) => !closed.has(f.day) && factMatches(a, f),
      )
    : [];
  return {
    facts: [...snap, ...live] as (LiveTaskFact & { supersedesId?: string | null })[],
    corrections: snap.filter((f) => f.supersedesId).length,
  };
}

/**
 * Completed tasks per person per month (YYYY-MM), from the same facts as `taskFacts` but
 * counted in the database: the scorecard's peer median needs only the counts.
 */
export async function factCountsByMonth(
  orgId: string,
  tz: string,
  a: Applied,
  p: Period,
  now: Date,
): Promise<Map<string, Map<string, number>>> {
  const closed = new Set(
    (
      await prisma.kpiSnapshotDay.findMany({
        where: { orgId, day: { gte: p.from, lte: p.to } },
        select: { day: true },
      })
    ).map((d) => d.day),
  );
  const out = new Map<string, Map<string, number>>();
  const add = (month: string, userId: string, n: number) => {
    const m = out.get(month) ?? new Map<string, number>();
    m.set(userId, (m.get(userId) ?? 0) + n);
    out.set(month, m);
  };
  if (closed.size) {
    const rows = await prisma.kpiTaskFact.groupBy({
      by: ["day", "userId"],
      where: {
        orgId,
        day: { in: [...closed] },
        supersededAt: null,
        userId: { not: null },
        workspaceId: { in: a.workspaceIds },
        ...(a.userIds ? { userId: { in: a.userIds } } : {}),
      },
      _count: { _all: true },
    });
    for (const r of rows) add(r.day.slice(0, 7), r.userId!, r._count._all);
  }
  const open: string[] = [];
  for (let d = p.from; d <= p.to; d = addDays(d, 1)) if (!closed.has(d)) open.push(d);
  if (open.length)
    for (const f of await liveTaskFacts(prisma, orgId, tz, open[0]!, open.at(-1)!, now))
      if (!closed.has(f.day) && f.userId && factMatches(a, f)) add(f.day.slice(0, 7), f.userId, 1);
  return out;
}

async function timeFacts(
  orgId: string,
  tz: string,
  p: Period,
  userIds: string[] | null,
  now: Date,
) {
  const closed = new Set(
    (
      await prisma.kpiSnapshotDay.findMany({
        where: { orgId, day: { gte: p.from, lte: p.to } },
        select: { day: true },
      })
    ).map((d) => d.day),
  );
  const snap = closed.size
    ? await prisma.kpiTimeFact.findMany({
        where: {
          orgId,
          day: { in: [...closed] },
          supersededAt: null,
          minutes: { gt: 0 },
          ...(userIds ? { userId: { in: userIds } } : {}),
        },
        select: {
          day: true,
          userId: true,
          taskId: true,
          workspaceId: true,
          projectId: true,
          minutes: true,
          supersedesId: true,
        },
      })
    : [];
  const open: string[] = [];
  for (let d = p.from; d <= p.to; d = addDays(d, 1)) if (!closed.has(d)) open.push(d);
  const live = open.length
    ? (
        await liveTimeFacts(prisma, orgId, tz, open[0]!, open.at(-1)!, now, userIds ?? undefined)
      ).filter((f) => !closed.has(f.day))
    : [];
  return {
    facts: [...snap, ...live] as LiveTimeFact[],
    corrections: snap.filter((f) => f.supersedesId).length,
  };
}

export interface KpiSet extends DeliveryKpis {
  utilisation: number | null;
  loggedMin: number;
  scheduledMin: number;
  pausedMin: number;
  overdueOpen: number;
}

async function kpisFor(
  orgId: string,
  tz: string,
  a: Applied,
  p: Period,
  people: { id: string }[],
  off: { holidays: Set<string>; leave: Map<string, Set<string>> },
  schedules: Map<string, { days: number[]; startMin: number; endMin: number }>,
  now: Date,
) {
  const { start, end } = dayWindow(p.from, p.to, tz);
  const cond = taskConds(a);
  const [tf, due, reopens, paused, time] = await Promise.all([
    taskFacts(orgId, tz, a, p, now),
    prisma.$queryRaw<{ done: number; open: number }[]>`
      select count(*) filter (where s.category = 'DONE')::int as done,
             count(*) filter (where s.category not in ('DONE', 'CANCELLED'))::int as open
      from tasks t join projects p on p.id = t.project_id join statuses s on s.id = t.status_id
      where t.org_id = ${orgId}::uuid and t.due_at >= ${start} and t.due_at < ${end} and ${cond}`,
    prisma.$queryRaw<{ n: number }[]>`
      select count(*)::int as n
      from task_status_changes c join tasks t on t.id = c.task_id join projects p on p.id = t.project_id
      where c.org_id = ${orgId}::uuid and c.at >= ${start} and c.at < ${end}
        and c.from_category = 'DONE' and c.to_category <> 'DONE' and ${cond}`,
    // Time paused (blocked or on hold) inside the period, for tasks in scope.
    prisma.$queryRaw<{ min: number }[]>`
      with c as (
        select c.at, c.to_category,
               lead(c.at) over (partition by c.task_id order by c.at, c.id) as nxt
        from task_status_changes c join tasks t on t.id = c.task_id join projects p on p.id = t.project_id
        where c.org_id = ${orgId}::uuid and c.at < ${end} and ${cond}
          and c.task_id in (select x.task_id from task_status_changes x
                            where x.org_id = ${orgId}::uuid and x.to_category = 'PAUSED' and x.at < ${end})
      )
      select coalesce(round(sum(extract(epoch from (least(coalesce(nxt, ${now}), ${end}) - greatest(at, ${start})))) / 60), 0)::int as min
      from c where to_category = 'PAUSED' and coalesce(nxt, ${now}) > ${start}`,
    timeFacts(orgId, tz, p, a.userIds ?? people.map((x) => x.id), now),
  ]);
  const visibleTime = time.facts.filter(
    (f) => a.workspaceIds.includes(f.workspaceId) && (!a.projectId || f.projectId === a.projectId),
  );
  // §2.3: a person's restricted hours still count in their own utilisation, so for the people
  // scopes utilisation uses all their time; for workspace scopes, the scope's time only.
  const filtered = a.projectId || a.priority || a.label;
  const utilTime = a.userIds && !filtered ? time.facts : visibleTime;
  const loggedMin = utilTime.reduce((s, f) => s + f.minutes, 0);
  const scheduledMin = people.reduce((s, person) => {
    const sched = schedules.get(person.id) ?? {
      days: [1, 2, 3, 4, 5],
      startMin: 540,
      endMin: 1050,
    };
    const offDays = new Set([...off.holidays, ...(off.leave.get(person.id) ?? [])]);
    return s + scheduledMinutes(p, sched, offDays);
  }, 0);
  const k = delivery({
    facts: tf.facts,
    dueDone: due[0]?.done ?? 0,
    dueOpen: due[0]?.open ?? 0,
    reopens: reopens[0]?.n ?? 0,
    period: p,
  });
  return {
    kpis: {
      ...k,
      utilisation: rate(loggedMin, scheduledMin),
      loggedMin,
      scheduledMin,
      pausedMin: paused[0]?.min ?? 0,
      overdueOpen: 0,
    } satisfies KpiSet,
    facts: tf.facts,
    time: time.facts,
    corrections: tf.corrections + time.corrections,
  };
}

export interface DashboardData {
  scope: { kind: KpiScope["kind"]; label: string };
  scopes: { kind: KpiScope["kind"]; label: string }[];
  range: string;
  period: Period;
  previous: Period;
  filters: {
    workspaceId: string | null;
    projectId: string | null;
    userId: string | null;
    priority: Priority | null;
    label: string | null;
  };
  options: {
    workspaces: { id: string; name: string }[];
    projects: { id: string; name: string; workspaceId: string }[];
    people: { id: string; name: string }[];
    labels: string[];
  };
  current: KpiSet;
  before: KpiSet;
  corrections: number;
  minSample: number;
  throughput: { week: string; count: number }[];
  velocity: { week: string; hours: number }[];
  burnup: { day: string; scope: number; done: number }[];
  status: { category: string; count: number }[];
  ageing: { label: string; count: number }[];
  workload: { id: string; name: string; open: number; overdue: number; estimateMin: number }[];
  heatmap: {
    weeks: string[];
    rows: { id: string; name: string; cells: { logged: number; scheduled: number }[] }[];
  };
  timeByProject: { label: string; minutes: number; restricted: boolean }[];
  engagement: {
    id: string;
    name: string;
    activeDays: number | null;
    comments: number;
    followUps: number;
    answered: number;
    medianResponseMin: number | null;
  }[];
  peopleTotal: number;
  /** When these figures were computed (ISO); they can be up to KPI_CACHE_SECONDS old. */
  computedAt: string;
}

/**
 * The dashboard for this viewer, or null if they have no scope (Guests).
 *
 * An organisation-wide dashboard at seed scale (100,000 tasks) takes 1.5–2 s of database work.
 * Its figures depend only on what the scope covers and the filters, not on who asks, so the
 * result is kept in Redis for a short time (KPI_CACHE_SECONDS, default 60; 0 turns it off)
 * under a key made of exactly those. Two Admins with the same access share an entry; anyone
 * whose access differs gets their own. The page says when the figures were computed.
 */
export async function getDashboard(
  viewer: CurrentUser,
  f: ReportFilters,
  now = new Date(),
): Promise<DashboardData | null> {
  const { scope, scopes } = await resolveScope(viewer, f.scope);
  if (!scope) return null;
  const ttl = Number(process.env.KPI_CACHE_SECONDS ?? 60);
  if (!(ttl > 0)) return buildDashboard(viewer, f, now);
  const key = `kpi:dash:${createHash("sha256")
    .update(
      JSON.stringify([
        viewer.orgId,
        scope.kind,
        scope.label,
        [...scope.workspaceIds].sort(),
        scope.userIds ? [...scope.userIds].sort() : null,
        f.range ?? null,
        f.from ?? null,
        f.to ?? null,
        f.workspaceId ?? null,
        f.projectId ?? null,
        f.userId ?? null,
        f.priority ?? null,
        f.label ?? null,
      ]),
    )
    .digest("hex")}`;
  const hit = await cacheGet<DashboardData>(key);
  // The list of scopes on offer is the viewer's own, never shared.
  if (hit) return { ...hit, scopes };
  let pending = inflight.get(key);
  if (!pending) {
    pending = buildDashboard(viewer, f, now).finally(() => inflight.delete(key));
    inflight.set(key, pending);
  }
  const data = await pending;
  if (data) await cacheSet(key, data, ttl);
  return data && { ...data, scopes };
}

/** Requests for the same dashboard while one is being computed wait for it (per process). */
const inflight = new Map<string, Promise<DashboardData | null>>();

async function buildDashboard(
  viewer: CurrentUser,
  f: ReportFilters,
  now: Date,
): Promise<DashboardData | null> {
  const { scope, scopes } = await resolveScope(viewer, f.scope);
  if (!scope) return null;
  const org = await prisma.organization.findUniqueOrThrow({
    where: { id: viewer.orgId },
    select: { timezone: true, scorecardMinSample: true, loginActivity: true },
  });
  const tz = org.timezone || "UTC";
  const today = localDate(now, tz);
  const { range, period } = periodFor(f, today);
  const previous = previousPeriod(period);

  // Options inside the scope, and the filters checked against them.
  const [workspaces, projects, allPeople, labels] = await Promise.all([
    prisma.workspace.findMany({
      where: { id: { in: scope.workspaceIds } },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    prisma.project.findMany({
      where: { workspaceId: { in: scope.workspaceIds }, archivedAt: null },
      select: { id: true, name: true, workspaceId: true },
      orderBy: { name: "asc" },
    }),
    scopePeople(viewer, scope),
    prisma.label.findMany({
      where: { workspaceId: { in: scope.workspaceIds } },
      select: { name: true },
      distinct: ["name"],
      orderBy: { name: "asc" },
    }),
  ]);
  const workspaceId = workspaces.some((w) => w.id === f.workspaceId) ? f.workspaceId! : null;
  const projectId = projects.some(
    (p) => p.id === f.projectId && (!workspaceId || p.workspaceId === workspaceId),
  )
    ? f.projectId!
    : null;
  const userId = allPeople.some((p) => p.id === f.userId) ? f.userId! : null;
  const priority = PRIORITIES.includes(f.priority as Priority) ? (f.priority as Priority) : null;
  const label = labels.some((l) => l.name === f.label) ? f.label! : null;
  const applied: Applied = {
    workspaceIds: workspaceId ? [workspaceId] : scope.workspaceIds,
    userIds: userId ? [userId] : scope.userIds,
    projectId,
    priority,
    label,
  };
  const people = userId
    ? allPeople.filter((p) => p.id === userId)
    : workspaceId && scope.userIds === null
      ? await scopePeople(viewer, scope, workspaceId)
      : allPeople;

  // Schedules, holidays and leave for utilisation and the heatmap.
  const ids = people.map((p) => p.id);
  const [settings, holidays, leave] = await Promise.all([
    prisma.notificationSettings.findMany({
      where: { userId: { in: ids } },
      select: { userId: true, workDays: true, workStartMin: true, workEndMin: true },
    }),
    prisma.holiday.findMany({ where: { orgId: viewer.orgId }, select: { date: true } }),
    prisma.leave.findMany({
      where: {
        orgId: viewer.orgId,
        userId: { in: ids },
        endDate: { gte: previous.from },
        startDate: { lte: period.to },
      },
      select: { userId: true, startDate: true, endDate: true },
    }),
  ]);
  const schedules = new Map(
    settings.map((s) => [
      s.userId,
      { days: s.workDays, startMin: s.workStartMin, endMin: s.workEndMin },
    ]),
  );
  const leaveDays = new Map<string, Set<string>>();
  for (const l of leave) {
    const set = leaveDays.get(l.userId) ?? new Set<string>();
    for (let d = l.startDate; d <= l.endDate; d = addDays(d, 1)) set.add(d);
    leaveDays.set(l.userId, set);
  }
  const off = { holidays: new Set(holidays.map((h) => h.date)), leave: leaveDays };

  const cond = taskConds(applied);
  const { start, end } = dayWindow(period.from, period.to, tz);
  const [cur, prev, openRows, burnupRows, engagementRows] = await Promise.all([
    kpisFor(viewer.orgId, tz, applied, period, people, off, schedules, now),
    kpisFor(viewer.orgId, tz, applied, previous, people, off, schedules, now),
    // Open work in one pass: by status, by person (workload) and by days overdue (ageing).
    prisma.$queryRaw<
      {
        g: number;
        category: string | null;
        user_id: string | null;
        bucket: number | null;
        n: number;
        overdue: number;
        est: number;
      }[]
    >`
        select grouping(s.category, t.accountable_assignee_id, b.bucket)::int as g,
               s.category::text as category, t.accountable_assignee_id as user_id, b.bucket,
               count(*)::int as n, count(*) filter (where t.due_at < ${now})::int as overdue,
               coalesce(sum(t.estimate_current_min), 0)::int as est
        from tasks t join projects p on p.id = t.project_id join statuses s on s.id = t.status_id
        cross join lateral (
          select case when t.due_at < ${now} then
            greatest(1, ceil(extract(epoch from (${now} - t.due_at)) / 86400))::int end as bucket
        ) b
        where t.org_id = ${viewer.orgId}::uuid and ${cond}
          and s.category not in ('DONE', 'CANCELLED')
        group by grouping sets ((s.category), (t.accountable_assignee_id), (b.bucket))`,
    // Burnup in one pass: work in scope at the start of the period (day null), then created
    // day by day.
    prisma.$queryRaw<{ day: string | null; n: number }[]>`
        select case when t.created_at >= ${start}
                    then to_char(t.created_at at time zone ${tz}, 'YYYY-MM-DD') end as day,
               count(*)::int as n
        from tasks t join projects p on p.id = t.project_id join statuses s on s.id = t.status_id
        where t.org_id = ${viewer.orgId}::uuid and ${cond}
          and s.category <> 'CANCELLED' and t.created_at < ${end}
          and (t.created_at >= ${start} or t.completed_at is null or t.completed_at >= ${start})
        group by 1`,
    engagement(viewer.orgId, tz, applied, ids.slice(0, PEOPLE_LIMIT), start, end),
  ]);

  // Charts.
  const throughput = perWeek(
    cur.facts.map((x) => x.day),
    period,
  ).map((w) => ({
    week: w.week,
    count: w.count,
  }));
  const velMap = new Map(throughput.map((w) => [w.week, 0]));
  for (const x of cur.facts) {
    const w = weekOf(x.day);
    if (velMap.has(w)) velMap.set(w, velMap.get(w)! + (x.baselineMin ?? x.estimateMin ?? 0));
  }
  const velocity = [...velMap].map(([week, min]) => ({ week, hours: Math.round(min / 6) / 10 }));

  const createdByDay = new Map(
    burnupRows.filter((r) => r.day !== null).map((r) => [r.day!, r.n] as const),
  );
  const doneByDay = new Map<string, number>();
  for (const x of cur.facts) doneByDay.set(x.day, (doneByDay.get(x.day) ?? 0) + 1);
  const burnup: DashboardData["burnup"] = [];
  let scopeN = burnupRows.find((r) => r.day === null)?.n ?? 0;
  let doneN = 0;
  for (let d = period.from; d <= period.to; d = addDays(d, 1)) {
    scopeN += createdByDay.get(d) ?? 0;
    doneN += doneByDay.get(d) ?? 0;
    burnup.push({ day: d, scope: scopeN, done: doneN });
  }

  const ORDER = ["NOT_STARTED", "ACTIVE", "REVIEW", "PAUSED"];
  const status = ORDER.map((category) => ({
    category,
    count: openRows.find((r) => r.g === 3 && r.category === category)?.n ?? 0,
  }));
  // grouping(): 3 = by status, 5 = by person, 6 = by days overdue.
  const overdueByDays = openRows.filter((r) => r.g === 6 && r.bucket !== null);
  cur.kpis.overdueOpen = overdueByDays.reduce((n, r) => n + r.n, 0);
  const ageingRows = AGEING.map((b) => ({ label: b.label, count: 0 }));
  for (const r of overdueByDays)
    ageingRows[AGEING.findIndex((b) => r.bucket! <= b.max)]!.count += r.n;
  const inScope = new Set(ids);

  const names = new Map(people.map((p) => [p.id, p.name]));
  const workload = openRows
    .filter((r) => r.g === 5 && r.user_id !== null && inScope.has(r.user_id))
    .map((r) => ({
      id: r.user_id!,
      name: names.get(r.user_id!) ?? "Unknown",
      open: r.n,
      overdue: r.overdue,
      estimateMin: r.est,
    }))
    .sort((x, y) => y.open - x.open)
    .slice(0, PEOPLE_LIMIT);

  // Heatmap: logged against scheduled, per person per week.
  const weeks = throughput.map((w) => w.week);
  const loggedBy = new Map<string, number>();
  const utilTime =
    applied.userIds && !(projectId || priority || label)
      ? cur.time
      : cur.time.filter(
          (x) =>
            applied.workspaceIds.includes(x.workspaceId) &&
            (!projectId || x.projectId === projectId),
        );
  for (const x of utilTime) {
    const k = `${x.userId}|${weekOf(x.day)}`;
    loggedBy.set(k, (loggedBy.get(k) ?? 0) + x.minutes);
  }
  const personTotal = new Map<string, number>();
  for (const x of utilTime) personTotal.set(x.userId, (personTotal.get(x.userId) ?? 0) + x.minutes);
  const heatPeople = [...people]
    .sort(
      (x, y) =>
        (personTotal.get(y.id) ?? 0) - (personTotal.get(x.id) ?? 0) || x.name.localeCompare(y.name),
    )
    .slice(0, 20);
  const heatmap = {
    weeks,
    rows: heatPeople.map((person) => {
      const sched = schedules.get(person.id) ?? {
        days: [1, 2, 3, 4, 5],
        startMin: 540,
        endMin: 1050,
      };
      const offDays = new Set([...off.holidays, ...(leaveDays.get(person.id) ?? [])]);
      return {
        id: person.id,
        name: person.name,
        cells: weeks.map((w) => {
          const wp = {
            from: w < period.from ? period.from : w,
            to: addDays(w, 6) > period.to ? period.to : addDays(w, 6),
          };
          return {
            logged: loggedBy.get(`${person.id}|${w}`) ?? 0,
            scheduled: scheduledMinutes(wp, sched, offDays),
          };
        }),
      };
    }),
  };

  // Time by project; another workspace's hours show as one "Restricted work" line (§2.3).
  const projectNames = new Map(projects.map((p) => [p.id, p.name]));
  const byProject = new Map<string, { label: string; minutes: number; restricted: boolean }>();
  for (const x of utilTime) {
    const visible = applied.workspaceIds.includes(x.workspaceId) && projectNames.has(x.projectId);
    const key = visible ? x.projectId : "restricted";
    const row = byProject.get(key) ?? {
      label: visible ? projectNames.get(x.projectId)! : "Restricted work",
      minutes: 0,
      restricted: !visible,
    };
    row.minutes += x.minutes;
    byProject.set(key, row);
  }
  const projRows = [...byProject.values()].sort((x, y) => y.minutes - x.minutes);
  const top = projRows.filter((r) => !r.restricted).slice(0, 8);
  const rest = projRows.filter((r) => !r.restricted).slice(8);
  const restricted = projRows.find((r) => r.restricted);
  const timeByProject = [
    ...top,
    ...(rest.length
      ? [
          {
            label: `Other (${rest.length} projects)`,
            minutes: rest.reduce((s, r) => s + r.minutes, 0),
            restricted: false,
          },
        ]
      : []),
    ...(restricted ? [restricted] : []),
  ];

  return {
    scope: { kind: scope.kind, label: scope.label },
    scopes: scopes.map((s) => ({ kind: s.kind, label: s.label })),
    range,
    period,
    previous,
    filters: { workspaceId, projectId, userId, priority, label },
    options: {
      workspaces,
      projects: projects.filter((p) => !workspaceId || p.workspaceId === workspaceId),
      people: allPeople.map((p) => ({ id: p.id, name: p.name })),
      labels: labels.map((l) => l.name),
    },
    current: cur.kpis,
    before: prev.kpis,
    corrections: cur.corrections,
    minSample: org.scorecardMinSample,
    throughput,
    velocity,
    burnup,
    status,
    ageing: ageingRows,
    workload,
    heatmap,
    timeByProject,
    // §6.1: with activity tracking switched off, active days aren't shown.
    engagement: engagementRows.map((r) => ({
      ...r,
      activeDays: org.loginActivity ? r.activeDays : null,
      name: names.get(r.id) ?? "Unknown",
    })),
    peopleTotal: people.length,
    computedAt: now.toISOString(),
  };
}

/**
 * §9 engagement per person: days with any recorded action, comments written, follow-ups
 * answered and the median time to answer. Only actions in the scope's workspaces count.
 */
async function engagement(
  orgId: string,
  tz: string,
  a: Applied,
  ids: string[],
  start: Date,
  end: Date,
) {
  if (!ids.length) return [];
  const [active, comments, follow] = await Promise.all([
    prisma.$queryRaw<{ id: string; n: number }[]>`
      select actor_id as id, count(distinct (created_at at time zone ${tz})::date)::int as n
      from audit_log
      where org_id = ${orgId}::uuid and actor_id = any(${ids}::uuid[])
        and created_at >= ${start} and created_at < ${end}
        and (workspace_id is null or workspace_id = any(${a.workspaceIds}::uuid[]))
      group by 1`,
    prisma.$queryRaw<{ id: string; n: number }[]>`
      select c.author_id as id, count(*)::int as n
      from comments c join tasks t on t.id = c.task_id join projects p on p.id = t.project_id
      where c.org_id = ${orgId}::uuid and c.author_id = any(${ids}::uuid[])
        and c.created_at >= ${start} and c.created_at < ${end} and c.deleted_at is null
        and p.workspace_id = any(${a.workspaceIds}::uuid[])
      group by 1`,
    prisma.$queryRaw<{ id: string; sent: number; answered: number; med: number | null }[]>`
      select r.assignee_id as id, count(*)::int as sent,
             count(r.responded_at)::int as answered,
             percentile_cont(0.5) within group (order by extract(epoch from (r.responded_at - r.sent_at)) / 60)
               filter (where r.responded_at is not null) as med
      from follow_up_requests r join follow_ups f on f.id = r.follow_up_id
      join tasks t on t.id = f.task_id join projects p on p.id = t.project_id
      where r.org_id = ${orgId}::uuid and r.assignee_id = any(${ids}::uuid[])
        and r.sent_at >= ${start} and r.sent_at < ${end}
        and p.workspace_id = any(${a.workspaceIds}::uuid[])
      group by 1`,
  ]);
  const get = <T extends { id: string }>(rows: T[], id: string) => rows.find((r) => r.id === id);
  return ids.map((id) => {
    const fu = get(follow, id);
    return {
      id,
      activeDays: get(active, id)?.n ?? 0,
      comments: get(comments, id)?.n ?? 0,
      followUps: fu?.sent ?? 0,
      answered: fu?.answered ?? 0,
      medianResponseMin: fu?.med == null ? null : Math.round(fu.med),
    };
  });
}

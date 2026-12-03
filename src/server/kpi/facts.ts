/**
 * KPI facts and the nightly snapshot (SPEC.md §9).
 *
 * A task fact is one completed task, credited to its accountable assignee; a time fact is the
 * minutes one person logged on one task on one day, credited to whoever logged them. Days are
 * local dates in the organisation's timezone.
 *
 * The worker snapshots each closed day once. Reports read the snapshot for closed days and
 * compute anything newer live, so a closed period does not shift under people's feet. Each
 * night the last 30 closed days are checked against the live data again; a difference (time
 * logged late, an estimate or due date corrected) is written as a new fact that supersedes the
 * old one, and reports say how many corrections a period contains.
 */
import { Prisma, type PrismaClient } from "@prisma/client";
import { timeline, type Category } from "@/lib/domain/kpi";
import { allocateByLocalDay, localDate } from "@/lib/domain/timer";
import { addDays, atLocal } from "@/lib/domain/working-time";

type Db = PrismaClient | Prisma.TransactionClient;

export interface LiveTaskFact {
  day: string;
  taskId: string;
  workspaceId: string;
  projectId: string;
  userId: string | null;
  priority: "URGENT" | "HIGH" | "MEDIUM" | "LOW";
  labels: string[];
  completedAt: Date;
  dueAt: Date | null;
  leadMin: number;
  cycleMin: number | null;
  cycleActiveMin: number | null;
  baselineMin: number | null;
  estimateMin: number | null;
  loggedMin: number;
}

export interface LiveTimeFact {
  day: string;
  userId: string;
  taskId: string;
  workspaceId: string;
  projectId: string;
  minutes: number;
}

/** The instants a range of local dates covers, in a timezone. */
export function dayWindow(from: string, to: string, tz: string) {
  return { start: atLocal(from, 0, tz), end: atLocal(addDays(to, 1), 0, tz) };
}

/** Facts for tasks completed between two local dates (inclusive), straight from the tasks. */
export async function liveTaskFacts(
  db: Db,
  orgId: string,
  tz: string,
  from: string,
  to: string,
  now = new Date(),
): Promise<LiveTaskFact[]> {
  const { start, end } = dayWindow(from, to, tz);
  const rows = await db.$queryRaw<
    {
      id: string;
      workspace_id: string;
      project_id: string;
      user_id: string | null;
      priority: LiveTaskFact["priority"];
      labels: string[];
      completed_at: Date;
      due_at: Date | null;
      created_at: Date;
      baseline: number | null;
      estimate: number | null;
      logged: number;
    }[]
  >`
    select t.id, p.workspace_id, t.project_id, t.accountable_assignee_id as user_id, t.priority,
           array(select l.name from task_labels tl join labels l on l.id = tl.label_id
                 where tl.task_id = t.id order by l.name) as labels,
           t.completed_at, t.due_at, t.created_at,
           t.estimate_baseline_min as baseline, t.estimate_current_min as estimate,
           coalesce((select round(sum(extract(epoch from (coalesce(e.ended_at, ${now}) - e.started_at))) / 60)
                     from time_entries e
                     where e.task_id = t.id and e.deleted_at is null and e.state = 'APPROVED'), 0)::int as logged
    from tasks t
    join projects p on p.id = t.project_id
    join statuses s on s.id = t.status_id
    where t.org_id = ${orgId}::uuid and t.deleted_at is null and s.category = 'DONE'
      and t.completed_at >= ${start} and t.completed_at < ${end}`;
  if (!rows.length) return [];
  const changes = await db.$queryRaw<{ task_id: string; at: Date; to_category: Category }[]>`
    select task_id, at, to_category from task_status_changes
    where task_id = any(${rows.map((r) => r.id)}::uuid[])
    order by task_id, at, id`;
  const byTask = new Map<string, { at: Date; toCategory: Category }[]>();
  for (const c of changes) {
    const list = byTask.get(c.task_id) ?? [];
    list.push({ at: c.at, toCategory: c.to_category });
    byTask.set(c.task_id, list);
  }
  return rows.map((r) => {
    const tl = timeline(byTask.get(r.id) ?? [], r.completed_at);
    return {
      day: localDate(r.completed_at, tz),
      taskId: r.id,
      workspaceId: r.workspace_id,
      projectId: r.project_id,
      userId: r.user_id,
      priority: r.priority,
      labels: r.labels,
      completedAt: r.completed_at,
      dueAt: r.due_at,
      leadMin: Math.max(
        0,
        Math.round((r.completed_at.getTime() - r.created_at.getTime()) / 60_000),
      ),
      cycleMin: tl.cycleMin,
      cycleActiveMin: tl.activeMin,
      baselineMin: r.baseline,
      estimateMin: r.estimate,
      loggedMin: r.logged,
    };
  });
}

/** Minutes logged per person, task and local day between two local dates (inclusive). */
export async function liveTimeFacts(
  db: Db,
  orgId: string,
  tz: string,
  from: string,
  to: string,
  now = new Date(),
  userIds?: readonly string[],
): Promise<LiveTimeFact[]> {
  const { start, end } = dayWindow(from, to, tz);
  const rows = await db.$queryRaw<
    {
      user_id: string;
      task_id: string;
      workspace_id: string;
      project_id: string;
      started_at: Date;
      ended_at: Date | null;
    }[]
  >`
    select e.user_id, e.task_id, p.workspace_id, t.project_id, e.started_at, e.ended_at
    from time_entries e
    join tasks t on t.id = e.task_id
    join projects p on p.id = t.project_id
    where e.org_id = ${orgId}::uuid and e.deleted_at is null and e.state = 'APPROVED'
      and e.started_at < ${end} and coalesce(e.ended_at, ${now}) > ${start}
      ${userIds ? Prisma.sql`and e.user_id = any(${[...userIds]}::uuid[])` : Prisma.empty}`;
  const acc = new Map<string, LiveTimeFact>();
  for (const r of rows) {
    const s = r.started_at < start ? start : r.started_at;
    const eRaw = r.ended_at ?? now;
    const e = eRaw > end ? end : eRaw;
    if (e <= s) continue;
    for (const [day, ms] of Object.entries(allocateByLocalDay(s, e, tz))) {
      const key = `${day}|${r.user_id}|${r.task_id}`;
      const f = acc.get(key) ?? {
        day,
        userId: r.user_id,
        taskId: r.task_id,
        workspaceId: r.workspace_id,
        projectId: r.project_id,
        minutes: 0,
      };
      f.minutes += ms / 60_000;
      acc.set(key, f);
    }
  }
  return [...acc.values()]
    .map((f) => ({ ...f, minutes: Math.round(f.minutes) }))
    .filter((f) => f.minutes > 0);
}

// --- Snapshot ------------------------------------------------------------------------------

const RECHECK_DAYS = 30;
/** On the first run, history is snapshotted this far back. */
const FIRST_RUN_DAYS = 730;

const sameTask = (a: LiveTaskFact, b: Omit<LiveTaskFact, "day">) =>
  a.workspaceId === b.workspaceId &&
  a.projectId === b.projectId &&
  a.userId === b.userId &&
  a.priority === b.priority &&
  a.labels.join("\u0000") === b.labels.join("\u0000") &&
  (a.dueAt?.getTime() ?? null) === (b.dueAt?.getTime() ?? null) &&
  a.cycleMin === b.cycleMin &&
  a.cycleActiveMin === b.cycleActiveMin &&
  a.baselineMin === b.baselineMin &&
  a.estimateMin === b.estimateMin &&
  a.loggedMin === b.loggedMin;

const CORRECTED = "Changed after the day was closed";

/**
 * Snapshot every closed day not yet snapshotted, and re-check the last 30 closed days.
 * Idempotent: running it twice writes nothing new.
 */
export async function snapshotOrg(
  db: PrismaClient,
  org: { id: string; timezone: string },
  now = new Date(),
) {
  const tz = org.timezone || "UTC";
  const yesterday = addDays(localDate(now, tz), -1);
  const done = new Set(
    (
      await db.kpiSnapshotDay.findMany({
        where: { orgId: org.id, day: { gte: addDays(yesterday, -FIRST_RUN_DAYS) } },
        select: { day: true },
      })
    ).map((d) => d.day),
  );
  const first = done.size === 0;
  const from = addDays(yesterday, -(first ? FIRST_RUN_DAYS : RECHECK_DAYS) + 1);
  const [taskFacts, timeFacts] = await Promise.all([
    liveTaskFacts(db, org.id, tz, from, yesterday, now),
    liveTimeFacts(db, org.id, tz, from, yesterday, now),
  ]);
  let written = 0;
  let corrected = 0;
  // Days to close: every day in the window that isn't closed yet.
  const toClose: string[] = [];
  for (let d = from; d <= yesterday; d = addDays(d, 1)) if (!done.has(d)) toClose.push(d);
  const closing = new Set(toClose);

  await db.$transaction(
    async (tx) => {
      // New days: write everything.
      const newTasks = taskFacts.filter((f) => closing.has(f.day));
      const newTime = timeFacts.filter((f) => closing.has(f.day));
      if (newTasks.length)
        await tx.kpiTaskFact.createMany({ data: newTasks.map((f) => ({ ...f, orgId: org.id })) });
      if (newTime.length)
        await tx.kpiTimeFact.createMany({ data: newTime.map((f) => ({ ...f, orgId: org.id })) });
      written += newTasks.length + newTime.length;

      // Closed days in the re-check window: supersede what changed.
      const recheckFrom = addDays(yesterday, -RECHECK_DAYS + 1);
      const closedDays = [...done].filter((d) => d >= recheckFrom && d <= yesterday);
      if (closedDays.length) {
        const [oldTasks, oldTime] = await Promise.all([
          tx.kpiTaskFact.findMany({
            where: { orgId: org.id, day: { in: closedDays }, supersededAt: null },
          }),
          tx.kpiTimeFact.findMany({
            where: { orgId: org.id, day: { in: closedDays }, supersededAt: null },
          }),
        ]);
        const oldTaskBy = new Map(oldTasks.map((f) => [`${f.day}|${f.taskId}`, f]));
        for (const f of taskFacts) {
          if (!closedDays.includes(f.day)) continue;
          const old = oldTaskBy.get(`${f.day}|${f.taskId}`);
          if (old && sameTask(f, old)) continue;
          if (old)
            await tx.kpiTaskFact.update({ where: { id: old.id }, data: { supersededAt: now } });
          await tx.kpiTaskFact.create({
            data: { ...f, orgId: org.id, supersedesId: old?.id ?? null, reason: CORRECTED },
          });
          corrected++;
        }
        const oldTimeBy = new Map(oldTime.map((f) => [`${f.day}|${f.userId}|${f.taskId}`, f]));
        const seen = new Set<string>();
        for (const f of timeFacts) {
          if (!closedDays.includes(f.day)) continue;
          const key = `${f.day}|${f.userId}|${f.taskId}`;
          seen.add(key);
          const old = oldTimeBy.get(key);
          if (old && old.minutes === f.minutes) continue;
          if (old)
            await tx.kpiTimeFact.update({ where: { id: old.id }, data: { supersededAt: now } });
          await tx.kpiTimeFact.create({
            data: { ...f, orgId: org.id, supersedesId: old?.id ?? null, reason: CORRECTED },
          });
          corrected++;
        }
        // Time removed later (an entry deleted or rejected): a zero-minute correction.
        for (const [key, old] of oldTimeBy) {
          if (seen.has(key) || old.minutes === 0) continue;
          await tx.kpiTimeFact.update({ where: { id: old.id }, data: { supersededAt: now } });
          await tx.kpiTimeFact.create({
            data: {
              orgId: org.id,
              day: old.day,
              userId: old.userId,
              taskId: old.taskId,
              workspaceId: old.workspaceId,
              projectId: old.projectId,
              minutes: 0,
              supersedesId: old.id,
              reason: CORRECTED,
            },
          });
          corrected++;
        }
      }
      if (toClose.length)
        await tx.kpiSnapshotDay.createMany({
          data: toClose.map((day) => ({ orgId: org.id, day })),
          skipDuplicates: true,
        });
    },
    { timeout: 120_000 },
  );
  return { closed: toClose.length, written, corrected };
}

export async function runKpiSnapshots(now: Date, db: PrismaClient) {
  const orgs = await db.organization.findMany({ select: { id: true, timezone: true } });
  const total = { orgs: orgs.length, closed: 0, written: 0, corrected: 0 };
  for (const org of orgs) {
    const r = await snapshotOrg(db, org, now);
    total.closed += r.closed;
    total.written += r.written;
    total.corrected += r.corrected;
  }
  return total;
}

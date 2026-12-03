/**
 * Activity signals (SPEC.md §6.1). Telemetry, stored apart from the audit log, each category
 * behind its own organisation switch: view tracking (last opened), read receipts ("seen by")
 * and login activity (last login, last active). Shown only to Admins, the workspace's managers
 * and the assignees' reporting managers, and only on tasks they can see.
 */
import type { Prisma, PrismaClient } from "@prisma/client";
import type { Redis } from "ioredis";
import { can } from "@/lib/auth/policy";
import {
  staleFlags,
  VIEW_THROTTLE_MS,
  type StaleFlag,
  type StaleSchedule,
} from "@/lib/domain/activity";
import { prisma } from "./db";
import type { CurrentUser } from "./session";
import { loadTaskContext } from "./task-context";
import { trackingForTasks } from "./time/tracking";

type Db = PrismaClient | Prisma.TransactionClient;

export interface OrgActivitySettings {
  viewTracking: boolean;
  readReceipts: boolean;
  loginActivity: boolean;
  staleNotOpenedDays: number | null;
  staleNoUpdateDays: number | null;
  staleNoTimeDays: number | null;
  auditRetentionDays: number;
  activityRetentionDays: number;
}

export async function activitySettings(db: Db, orgId: string): Promise<OrgActivitySettings> {
  const o = await db.organization.findUniqueOrThrow({
    where: { id: orgId },
    select: {
      viewTracking: true,
      readReceipts: true,
      loginActivity: true,
      staleNotOpenedDays: true,
      staleNoUpdateDays: true,
      staleNoTimeDays: true,
      auditRetentionDays: true,
      activityRetentionDays: true,
    },
  });
  return o;
}

/**
 * §6.1 last opened: one recorded view per person and task per 5 minutes. A single statement,
 * so concurrent opens can't double count, and nothing is written when view tracking is off.
 */
export async function recordTaskView(
  db: Db,
  orgId: string,
  userId: string,
  taskId: string,
  now = new Date(),
): Promise<boolean> {
  const cutoff = new Date(now.getTime() - VIEW_THROTTLE_MS);
  const n = await db.$executeRaw`
    INSERT INTO task_views (org_id, task_id, user_id, first_at, last_at, views)
    SELECT ${orgId}::uuid, ${taskId}::uuid, ${userId}::uuid, ${now}, ${now}, 1
    WHERE EXISTS (SELECT 1 FROM organizations WHERE id = ${orgId}::uuid AND view_tracking)
    ON CONFLICT (task_id, user_id) DO UPDATE
      SET last_at = EXCLUDED.last_at, views = task_views.views + 1
      WHERE task_views.last_at <= ${cutoff}`;
  return n > 0;
}

/** §6.1 last login, written with the login audit entry. */
export async function recordLogin(db: Db, orgId: string, userId: string, at = new Date()) {
  await db.$executeRaw`
    INSERT INTO user_activity (user_id, org_id, last_login_at, last_active_at)
    SELECT ${userId}::uuid, ${orgId}::uuid, ${at}, ${at}
    WHERE EXISTS (SELECT 1 FROM organizations WHERE id = ${orgId}::uuid AND login_activity)
    ON CONFLICT (user_id) DO UPDATE
      SET last_login_at = EXCLUDED.last_login_at,
          last_active_at = GREATEST(user_activity.last_active_at, EXCLUDED.last_active_at)`;
}

const ACTIVE_KEY = "activity:last";

/** §6.1 last active: a heartbeat held in Redis (one hash field per person). */
export async function markActive(redis: Redis, userId: string, now = Date.now()) {
  await redis.hset(ACTIVE_KEY, userId, String(now));
}

/** Worker: move the heartbeats from Redis to the database. */
export async function flushActivity(redis: Redis, db: PrismaClient): Promise<number> {
  const tmp = `${ACTIVE_KEY}:flush:${process.pid}:${Date.now()}`;
  try {
    await redis.rename(ACTIVE_KEY, tmp);
  } catch {
    return 0; // nothing recorded since the last flush
  }
  const all = await redis.hgetall(tmp);
  await redis.del(tmp);
  const ids = Object.keys(all);
  if (ids.length === 0) return 0;
  const users = await db.user.findMany({
    where: { id: { in: ids }, org: { loginActivity: true } },
    select: { id: true, orgId: true },
  });
  for (const u of users) {
    const at = new Date(Number(all[u.id]));
    await db.$executeRaw`
      INSERT INTO user_activity (user_id, org_id, last_active_at)
      VALUES (${u.id}::uuid, ${u.orgId}::uuid, ${at})
      ON CONFLICT (user_id) DO UPDATE
        SET last_active_at = GREATEST(user_activity.last_active_at, EXCLUDED.last_active_at)`;
  }
  return users.length;
}

// ---------------------------------------------------------------------------
// Schedules for staleness: working days, holidays and approved leave.

export async function staleSchedules(
  db: Db,
  orgId: string,
  userIds: readonly string[],
): Promise<{ forUser: (id: string | null) => StaleSchedule }> {
  const [users, settings, holidays, leave, org] = await Promise.all([
    db.user.findMany({ where: { id: { in: [...userIds] } }, select: { id: true, timezone: true } }),
    db.notificationSettings.findMany({
      where: { userId: { in: [...userIds] } },
      select: { userId: true, workDays: true },
    }),
    db.holiday.findMany({ where: { orgId }, select: { date: true } }),
    db.leave.findMany({
      where: { orgId, userId: { in: [...userIds] } },
      select: { userId: true, startDate: true, endDate: true },
    }),
    db.organization.findUnique({ where: { id: orgId }, select: { timezone: true } }),
  ]);
  const tz = new Map(users.map((u) => [u.id, u.timezone]));
  const days = new Map(settings.map((s) => [s.userId, s.workDays]));
  const hol = new Set(holidays.map((h) => h.date));
  return {
    forUser: (id) => ({
      timeZone: (id && tz.get(id)) || org?.timezone || "UTC",
      days: (id && days.get(id)) || [1, 2, 3, 4, 5],
      holidays: hol,
      leave: id
        ? leave.filter((l) => l.userId === id).map((l) => ({ start: l.startDate, end: l.endDate }))
        : [],
    }),
  };
}

export interface StaleTaskInput {
  id: string;
  createdAt: Date;
  accountableAssigneeId: string | null;
}

/**
 * Staleness flags for many tasks at once (the Needs-attention inbox). Open tasks only; the
 * caller has already applied the viewer's access filter.
 */
export async function staleFlagsFor(
  db: Db,
  orgId: string,
  tasks: readonly StaleTaskInput[],
  now = new Date(),
): Promise<Map<string, StaleFlag[]>> {
  const out = new Map<string, StaleFlag[]>();
  if (tasks.length === 0) return out;
  const ids = tasks.map((t) => t.id);
  const people = [
    ...new Set(tasks.map((t) => t.accountableAssigneeId).filter((x): x is string => !!x)),
  ];
  const [settings, views, acts, times, sched, tracked] = await Promise.all([
    activitySettings(db, orgId),
    db.taskView.findMany({
      where: { taskId: { in: ids }, userId: { in: people } },
      select: { taskId: true, userId: true, lastAt: true },
    }),
    db.taskActivity.findMany({
      where: { taskId: { in: ids } },
      select: { taskId: true, lastUpdateAt: true },
    }),
    db.timeEntry.groupBy({
      by: ["taskId"],
      where: { taskId: { in: ids }, deletedAt: null, state: { not: "REJECTED" } },
      _max: { startedAt: true, endedAt: true },
    }),
    staleSchedules(db, orgId, people),
    trackingForTasks(db, ids),
  ]);
  const viewOf = new Map(views.map((v) => [`${v.taskId}:${v.userId}`, v.lastAt]));
  const updOf = new Map(acts.map((a) => [a.taskId, a.lastUpdateAt]));
  const timeOf = new Map(
    times.map((t) => [t.taskId, t._max.endedAt ?? t._max.startedAt ?? null] as const),
  );
  for (const t of tasks) {
    const flags = staleFlags(
      {
        createdAt: t.createdAt,
        lastOpenedAt: t.accountableAssigneeId
          ? (viewOf.get(`${t.id}:${t.accountableAssigneeId}`) ?? null)
          : null,
        lastUpdateAt: updOf.get(t.id) ?? null,
        lastTimeAt: timeOf.get(t.id) ?? null,
        trackingOn: tracked.has(t.id),
        // Without an accountable assignee there is nobody whose opening to measure.
        viewTracking: settings.viewTracking && !!t.accountableAssigneeId,
      },
      {
        notOpenedDays: settings.staleNotOpenedDays,
        noUpdateDays: settings.staleNoUpdateDays,
        noTimeDays: settings.staleNoTimeDays,
      },
      sched.forUser(t.accountableAssigneeId),
      now,
    );
    if (flags.length) out.set(t.id, flags);
  }
  return out;
}

// ---------------------------------------------------------------------------
// The task's Activity panel (§6.1), for permitted viewers.

export interface TaskActivityView {
  lastUpdate: { at: string; by: string | null; what: string } | null;
  lastTimeAt: string | null;
  /** Assignees and when each last opened the task (view tracking). */
  assignees: { id: string; name: string; lastOpenedAt: string | null }[] | null;
  /** Everyone who has opened the task, most recent first (read receipts). */
  seenBy: { id: string; name: string; at: string }[] | null;
  /** How many of the people who saw the task did so after its latest comment. */
  latestComment: { at: string; seenBy: string[] } | null;
  stale: StaleFlag[];
}

export async function taskActivity(
  user: CurrentUser,
  taskId: string,
  now = new Date(),
): Promise<TaskActivityView | null> {
  const t = await loadTaskContext(user, taskId);
  if (!t || !can(user.actor, "task.viewActivity", t.resource)) return null;
  const settings = await activitySettings(prisma, t.orgId);
  const [act, time, views, latest, flags] = await Promise.all([
    prisma.taskActivity.findUnique({ where: { taskId } }),
    prisma.timeEntry.aggregate({
      where: { taskId, deletedAt: null, state: { not: "REJECTED" } },
      _max: { endedAt: true, startedAt: true },
    }),
    settings.viewTracking || settings.readReceipts
      ? prisma.taskView.findMany({ where: { taskId }, orderBy: { lastAt: "desc" }, take: 50 })
      : Promise.resolve([]),
    // The latest comment this viewer can see (private notes stay private).
    prisma.comment.findFirst({
      where: { taskId, deletedAt: null, ...(await visibleComments(user, t)) },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true, authorId: true },
    }),
    staleFlagsFor(prisma, t.orgId, [t], now),
  ]);
  const ids = [
    ...new Set([
      ...views.map((v) => v.userId),
      ...t.assignees.map((a) => a.userId),
      ...(act?.lastUpdateBy ? [act.lastUpdateBy] : []),
    ]),
  ];
  const names = new Map(
    (
      await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })
    ).map((u) => [u.id, u.name]),
  );
  const nameOf = (id: string) => names.get(id) ?? "Someone";
  const viewOf = new Map(views.map((v) => [v.userId, v.lastAt]));
  return {
    lastUpdate: act
      ? {
          at: act.lastUpdateAt.toISOString(),
          by: act.lastUpdateBy ? nameOf(act.lastUpdateBy) : null,
          what: act.lastUpdate,
        }
      : null,
    lastTimeAt: (time._max.endedAt ?? time._max.startedAt)?.toISOString() ?? null,
    assignees: settings.viewTracking
      ? t.assignees.map((a) => ({
          id: a.userId,
          name: nameOf(a.userId),
          lastOpenedAt: viewOf.get(a.userId)?.toISOString() ?? null,
        }))
      : null,
    seenBy: settings.readReceipts
      ? views.map((v) => ({ id: v.userId, name: nameOf(v.userId), at: v.lastAt.toISOString() }))
      : null,
    latestComment:
      settings.readReceipts && latest
        ? {
            at: latest.createdAt.toISOString(),
            seenBy: views
              .filter((v) => v.lastAt >= latest.createdAt && v.userId !== latest.authorId)
              .map((v) => nameOf(v.userId)),
          }
        : null,
    stale: flags.get(taskId) ?? [],
  };
}

async function visibleComments(
  user: CurrentUser,
  t: NonNullable<Awaited<ReturnType<typeof loadTaskContext>>>,
): Promise<Prisma.CommentWhereInput> {
  return can(user.actor, "task.viewPrivateManagerComments", t.resource)
    ? {}
    : { visibility: { not: "PRIVATE" } };
}

// ---------------------------------------------------------------------------
// Person-level signals (last login / last active), §6.1 visibility.

/**
 * Who may see a person's login activity: Admins, managers of a workspace the person belongs
 * to, and anyone above the person in the reporting line.
 */
export async function canSeePersonActivity(viewer: CurrentUser, personId: string) {
  if (viewer.id === personId) return true;
  if (viewer.orgRole === "ADMIN" || viewer.orgRole === "SUPER_ADMIN") return true;
  const managed = [...viewer.actor.memberships].filter(([, r]) => r === "MANAGER").map(([w]) => w);
  if (
    managed.length &&
    (await prisma.workspaceMembership.count({
      where: { userId: personId, workspaceId: { in: managed } },
    })) > 0
  )
    return true;
  // Walk up the person's reporting line (bounded against cycles).
  let id: string | null = personId;
  for (let i = 0; i < 10 && id; i++) {
    const u: { reportingManagerId: string | null } | null = await prisma.user.findUnique({
      where: { id },
      select: { reportingManagerId: true },
    });
    id = u?.reportingManagerId ?? null;
    if (id === viewer.id) return true;
  }
  return false;
}

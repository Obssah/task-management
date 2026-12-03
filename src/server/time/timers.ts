/**
 * Server-owned timers (SPEC.md §5.3–§5.5). The client only displays what the server says;
 * every duration comes from server time. One running timer per person is guaranteed by the
 * database (partial unique indexes on timers and open time entries), and entries can never
 * overlap (exclusion constraint), so two tabs starting at the same moment can't both win.
 *
 * Timer rows hold RUNNING / PAUSED state per person and task; stopping deletes the row. The
 * open time entry is the source of truth for elapsed time.
 */
import { Prisma, type PrismaClient, type Timer } from "@prisma/client";
import {
  discardEnd,
  forgottenTimerAction,
  localDate,
  type ForgottenTimerAction,
} from "@/lib/domain/timer";
import { recordEvent } from "../audit";
import { prisma } from "../db";
import { scheduleFor } from "../follow-ups";
import { notify } from "../notifications/enqueue";
import type { CurrentUser } from "../session";
import { allowed, loadTaskContext } from "../task-context";
import { trackingForTask } from "./tracking";

type Db = Prisma.TransactionClient | PrismaClient;
const MIN = 60_000;
/** A tab that reported within this long counts as "the app is open". */
export const APP_OPEN_MS = 2 * MIN;

export type TimerResult<T = object> =
  | ({ ok: true } & T)
  | {
      ok: false;
      error: string;
      code?: "NOT_FOUND" | "FORBIDDEN" | "INVALID" | "CONFLICT" | "SWITCH_NEEDED";
      running?: { taskId: string; key: string; title: string };
    };

export interface TimerView {
  taskId: string;
  key: string;
  title: string;
  state: "RUNNING" | "PAUSED";
  /** Start of the open segment, when running. */
  segmentStartedAt: string | null;
  /** This person's closed time on the task, in ms (the client adds the open segment). */
  loggedMs: number;
  promptKind: "LONG_RUN" | "END_OF_DAY" | null;
  promptAt: string | null;
  reviewPending: boolean;
  autoPauseReason: "IDLE" | "LONG_RUN" | "END_OF_DAY" | "MAX_RUN" | null;
  autoPausedAt: string | null;
  lastConfirmedAt: string;
}

const refuse = (error: string, code?: Exclude<TimerResult, { ok: true }>["code"]) =>
  ({ ok: false, error, code }) as const;

/** Unique / exclusion violations mean another start won the race. */
function isRace(e: unknown): boolean {
  if (e instanceof Prisma.PrismaClientKnownRequestError) {
    if (e.code === "P2002") return true;
    if (e.code === "P2010" || e.code === "P2034") return true;
  }
  const msg = e instanceof Error ? e.message : String(e);
  return /23P01|23505|time_entries_no_overlap|one_running_per_user|exclusion constraint/i.test(msg);
}

/** Closed (non-deleted, counted) time of one person, or everyone, on a task. */
async function loggedMsOn(db: Db, taskId: string, userId?: string): Promise<number> {
  const rows = await db.timeEntry.findMany({
    where: {
      taskId,
      ...(userId ? { userId } : {}),
      deletedAt: null,
      state: { not: "REJECTED" },
      endedAt: { not: null },
    },
    select: { startedAt: true, endedAt: true },
  });
  return rows.reduce((s, r) => s + (r.endedAt!.getTime() - r.startedAt.getTime()), 0);
}

/** Everyone's counted time on a task including running segments, up to `now`. */
export async function taskLoggedMs(db: Db, taskId: string, now = new Date()): Promise<number> {
  const rows = await db.timeEntry.findMany({
    where: { taskId, deletedAt: null, state: { not: "REJECTED" } },
    select: { startedAt: true, endedAt: true },
  });
  return rows.reduce(
    (s, r) => s + Math.max(0, (r.endedAt ?? now).getTime() - r.startedAt.getTime()),
    0,
  );
}

async function openEntry(db: Db, userId: string, taskId?: string) {
  return db.timeEntry.findFirst({
    where: { userId, endedAt: null, deletedAt: null, ...(taskId ? { taskId } : {}) },
  });
}

/** Close the person's open segment at `at` (never before it started). */
async function closeSegment(db: Db, userId: string, taskId: string, at: Date) {
  const e = await openEntry(db, userId, taskId);
  if (!e) return null;
  const end = at < e.startedAt ? e.startedAt : at;
  if (end.getTime() === e.startedAt.getTime()) {
    // Zero-length: keep nothing. (The row still needs an end after its start, and must not
    // stay open, or it would block the person's next timer.)
    await db.timeEntry.update({
      where: { id: e.id },
      data: { endedAt: new Date(end.getTime() + 1), deletedAt: new Date() },
    });
  } else {
    await db.timeEntry.update({ where: { id: e.id }, data: { endedAt: end } });
  }
  return { ...e, endedAt: end };
}

// ------------------------------------------------------------------ views

async function views(db: Db, userId: string): Promise<TimerView[]> {
  const timers = await db.timer.findMany({ where: { userId }, orderBy: { updatedAt: "desc" } });
  const out: TimerView[] = [];
  for (const t of timers) {
    const task = await db.task.findUnique({
      where: { id: t.taskId },
      select: { number: true, title: true, project: { select: { key: true } } },
    });
    if (!task) continue;
    const open = t.state === "RUNNING" ? await openEntry(db, userId, t.taskId) : null;
    out.push({
      taskId: t.taskId,
      key: `${task.project.key}-${task.number}`,
      title: task.title,
      state: t.state,
      segmentStartedAt: open?.startedAt.toISOString() ?? null,
      loggedMs: await loggedMsOn(db, t.taskId, userId),
      promptKind: t.promptKind,
      promptAt: t.promptAt?.toISOString() ?? null,
      reviewPending: t.reviewPending,
      autoPauseReason: t.autoPauseReason,
      autoPausedAt: t.autoPausedAt?.toISOString() ?? null,
      lastConfirmedAt: t.lastConfirmedAt.toISOString(),
    });
  }
  // Running first.
  return out.sort((a, b) => (a.state === b.state ? 0 : a.state === "RUNNING" ? -1 : 1));
}

/**
 * The person's timers, also recording a heartbeat (§5.4). Called on load, focus, reconnect
 * and every 30 seconds by each open tab; a check runs right away so prompts appear promptly.
 */
export async function getTimers(
  user: CurrentUser,
  opts: { heartbeat?: boolean; now?: Date } = {},
): Promise<{ timers: TimerView[]; serverNow: string }> {
  const now = opts.now ?? new Date();
  if (opts.heartbeat !== false) {
    // Check against the previous sign of life first: a laptop waking from sleep must still be
    // seen as idle, not refreshed by its own first heartbeat.
    const running = await prisma.timer.findFirst({
      where: { userId: user.id, state: "RUNNING" },
    });
    if (running) await checkTimer(prisma, running, now);
    await prisma.timer.updateMany({ where: { userId: user.id }, data: { lastSeenAt: now } });
  }
  return { timers: await views(prisma, user.id), serverNow: now.toISOString() };
}

// ------------------------------------------------------------------ start / pause / stop

async function trackableTask(user: CurrentUser, taskId: string) {
  const t = await loadTaskContext(user, taskId);
  if (!t) return { error: refuse("This task doesn’t exist or you can’t see it.", "NOT_FOUND") };
  if (!allowed(user, "task.trackTime", t))
    return { error: refuse("You can’t track time on this task.", "FORBIDDEN") };
  if (!(await trackingForTask(prisma, t.id)))
    return { error: refuse("Time tracking is off for this task.", "INVALID") };
  return { t };
}

/**
 * Start (or resume) the timer on a task. If another timer is running, the caller must confirm
 * the switch (`confirmSwitch`), which pauses the other one in the same transaction (§5.3).
 */
export async function startTimer(
  user: CurrentUser,
  taskId: string,
  opts: { confirmSwitch?: boolean; now?: Date } = {},
): Promise<TimerResult<{ timers: TimerView[] }>> {
  const { t, error } = await trackableTask(user, taskId);
  if (error) return error;
  if (t.status.category === "DONE" || t.status.category === "CANCELLED")
    return refuse("Reopen the task before tracking time on it.", "INVALID");
  const now = opts.now ?? new Date();
  try {
    const result = await prisma.$transaction(async (tx) => {
      const running = await tx.timer.findFirst({ where: { userId: user.id, state: "RUNNING" } });
      if (running && running.taskId === t.id) return { ok: true as const };
      if (running) {
        if (!opts.confirmSwitch) {
          const other = await tx.task.findUnique({
            where: { id: running.taskId },
            select: { id: true, number: true, title: true, project: { select: { key: true } } },
          });
          return {
            ok: false as const,
            error: "Another timer is running.",
            code: "SWITCH_NEEDED" as const,
            running: other
              ? {
                  taskId: other.id,
                  key: `${other.project.key}-${other.number}`,
                  title: other.title,
                }
              : undefined,
          };
        }
        await pauseInTx(tx, user, running, now, "switch");
      }
      const existing = await tx.timer.findUnique({
        where: { userId_taskId: { userId: user.id, taskId: t.id } },
      });
      const fields = {
        state: "RUNNING" as const,
        runStartedAt: now,
        lastConfirmedAt: now,
        lastSeenAt: now,
        promptKind: null,
        promptAt: null,
        autoPausedAt: null,
        autoPauseReason: null,
        // Starting again keeps any time an automatic pause left for review.
        reviewPending: false,
      };
      if (existing) await tx.timer.update({ where: { id: existing.id }, data: fields });
      else
        await tx.timer.create({
          data: { ...fields, orgId: user.orgId, userId: user.id, taskId: t.id },
        });
      await tx.timeEntry.create({
        data: {
          orgId: user.orgId,
          userId: user.id,
          taskId: t.id,
          startedAt: now,
          source: "TIMER",
          timezone: user.timezone ?? "UTC",
          createdById: user.id,
        },
      });
      await recordEvent(tx, {
        orgId: user.orgId,
        workspaceId: t.project.workspaceId,
        actorId: user.id,
        action: existing ? "timer.resume" : "timer.start",
        entityType: "task",
        entityId: t.id,
        changes: { at: now.toISOString(), switchedFrom: running?.taskId ?? null },
        source: "WEB",
        notify: [user.id],
      });
      return { ok: true as const };
    });
    if (!result.ok) return result;
  } catch (e) {
    if (isRace(e))
      return refuse("Another timer started at the same moment. Try again.", "CONFLICT");
    throw e;
  }
  return { ok: true, timers: await views(prisma, user.id) };
}

async function pauseInTx(
  tx: Prisma.TransactionClient,
  user: { id: string; orgId: string },
  timer: Timer,
  at: Date,
  why: "user" | "switch",
) {
  await closeSegment(tx, user.id, timer.taskId, at);
  await tx.timer.update({
    where: { id: timer.id },
    data: { state: "PAUSED", runStartedAt: null, promptKind: null, promptAt: null },
  });
  await recordEvent(tx, {
    orgId: user.orgId,
    actorId: user.id,
    action: "timer.pause",
    entityType: "task",
    entityId: timer.taskId,
    changes: { at: at.toISOString(), why },
    source: "WEB",
    notify: [user.id],
  });
  await checkEstimate(tx, timer.taskId, at);
}

export async function pauseTimer(
  user: CurrentUser,
  taskId: string,
  now = new Date(),
): Promise<TimerResult<{ timers: TimerView[] }>> {
  const done = await prisma.$transaction(async (tx) => {
    const timer = await tx.timer.findUnique({
      where: { userId_taskId: { userId: user.id, taskId } },
    });
    if (!timer) return false;
    if (timer.state === "RUNNING") await pauseInTx(tx, user, timer, now, "user");
    return true;
  });
  if (!done) return refuse("This timer has already stopped.", "CONFLICT");
  return { ok: true, timers: await views(prisma, user.id) };
}

/**
 * Stop: closes the open segment and removes the timer. Returns `overrun` when the task is now
 * over its estimate without a reason, so the client can ask for one (§5.5).
 */
export async function stopTimer(
  user: CurrentUser,
  taskId: string,
  now = new Date(),
): Promise<TimerResult<{ timers: TimerView[]; overrun: boolean }>> {
  const stopped = await prisma.$transaction(async (tx) => {
    const timer = await tx.timer.findUnique({
      where: { userId_taskId: { userId: user.id, taskId } },
    });
    if (!timer) return false;
    await closeSegment(tx, user.id, taskId, now);
    await tx.timer.delete({ where: { id: timer.id } });
    await recordEvent(tx, {
      orgId: user.orgId,
      actorId: user.id,
      action: "timer.stop",
      entityType: "task",
      entityId: taskId,
      changes: { at: now.toISOString() },
      source: "WEB",
      notify: [user.id],
    });
    await checkEstimate(tx, taskId, now);
    return true;
  });
  if (!stopped) return refuse("This timer has already stopped.", "CONFLICT");
  const task = await prisma.task.findUnique({
    where: { id: taskId },
    select: { estimateCurrentMin: true, overrunReason: true },
  });
  const overrun =
    !!task?.estimateCurrentMin &&
    !task.overrunReason &&
    (await taskLoggedMs(prisma, taskId, now)) > task.estimateCurrentMin * MIN;
  return { ok: true, timers: await views(prisma, user.id), overrun };
}

// ------------------------------------------------------------------ prompts and review (§5.4)

/** "Still working?" / end-of-day answer: keep going, or stop now. */
export async function answerPrompt(
  user: CurrentUser,
  taskId: string,
  keepGoing: boolean,
  now = new Date(),
): Promise<TimerResult<{ timers: TimerView[] }>> {
  if (!keepGoing) {
    const r = await stopTimer(user, taskId, now);
    return r.ok ? { ok: true, timers: r.timers } : r;
  }
  const n = await prisma.timer.updateMany({
    where: { userId: user.id, taskId, state: "RUNNING" },
    data: { lastConfirmedAt: now, lastSeenAt: now, promptKind: null, promptAt: null },
  });
  if (n.count !== 1) return refuse("This timer isn’t running any more.", "CONFLICT");
  return { ok: true, timers: await views(prisma, user.id) };
}

/**
 * After an automatic pause: keep the time, or discard what ran after the last confirmed
 * activity (§5.4). Discarding never removes time from before the segment started.
 */
export async function resolveReview(
  user: CurrentUser,
  taskId: string,
  keep: boolean,
): Promise<TimerResult<{ timers: TimerView[] }>> {
  const done = await prisma.$transaction(async (tx) => {
    const timer = await tx.timer.findUnique({
      where: { userId_taskId: { userId: user.id, taskId } },
    });
    if (!timer || !timer.reviewPending) return false;
    let discardedMs = 0;
    if (!keep && timer.autoPausedAt) {
      const last = await tx.timeEntry.findFirst({
        where: {
          userId: user.id,
          taskId,
          endedAt: timer.autoPausedAt,
          deletedAt: null,
          source: "TIMER",
        },
        orderBy: { startedAt: "desc" },
      });
      if (last) {
        const end = discardEnd(last.startedAt, timer.lastConfirmedAt, timer.autoPausedAt);
        discardedMs = timer.autoPausedAt.getTime() - end.getTime();
        await tx.timeEntry.update({
          where: { id: last.id },
          data:
            end.getTime() <= last.startedAt.getTime()
              ? { deletedAt: new Date() }
              : { endedAt: end },
        });
      }
    }
    await tx.timer.update({ where: { id: timer.id }, data: { reviewPending: false } });
    await recordEvent(tx, {
      orgId: user.orgId,
      actorId: user.id,
      action: "timer.review",
      entityType: "task",
      entityId: taskId,
      changes: { keep, discardedMin: Math.round(discardedMs / MIN) },
      source: "WEB",
      notify: [user.id],
    });
    return true;
  });
  if (!done) return refuse("There’s nothing to review on this timer.", "CONFLICT");
  return { ok: true, timers: await views(prisma, user.id) };
}

// ------------------------------------------------------------------ forgotten timers (worker)

async function rulesFor(db: Db, timer: Timer, now: Date) {
  const [org, sched] = await Promise.all([
    db.organization.findUnique({
      where: { id: timer.orgId },
      select: { idleMinutes: true, longRunMinutes: true, maxRunMinutes: true },
    }),
    scheduleFor(db, timer.userId),
  ]);
  return {
    now,
    lastHeartbeat: timer.lastSeenAt,
    idleMin: org?.idleMinutes ?? 15,
    longRunMin: org?.longRunMinutes ?? 120,
    maxRunMin: org?.maxRunMinutes ?? 600,
    timeZone: sched.timeZone,
    workDays: sched.days,
    workEndMin: sched.endMin,
    appOpen: !!timer.lastSeenAt && now.getTime() - timer.lastSeenAt.getTime() < APP_OPEN_MS,
  };
}

/** Apply the forgotten-timer rules to one running timer. Idempotent. */
export async function checkTimer(
  db: PrismaClient,
  timer: Timer,
  now: Date,
): Promise<ForgottenTimerAction["type"]> {
  if (timer.state !== "RUNNING" || !timer.runStartedAt) return "none";
  const rules = await rulesFor(db, timer, now);
  const action = forgottenTimerAction(
    {
      runStartedAt: timer.runStartedAt,
      lastConfirmedAt: timer.lastConfirmedAt,
      promptKind: timer.promptKind,
      promptAt: timer.promptAt,
      eodPromptDate: timer.eodPromptDate,
    },
    rules,
  );
  if (action.type === "none") {
    // Running time can cross a threshold too.
    await db.$transaction((tx) => checkEstimate(tx, timer.taskId, now));
    return "none";
  }
  await db.$transaction(async (tx) => {
    // Re-read under the transaction: the person may have answered meanwhile.
    const n = await tx.timer.updateMany({
      where: { id: timer.id, state: "RUNNING", updatedAt: timer.updatedAt },
      data:
        action.type === "prompt"
          ? {
              promptKind: action.kind,
              promptAt: action.at,
              ...(action.kind === "END_OF_DAY"
                ? { eodPromptDate: localDate(now, rules.timeZone) }
                : {}),
            }
          : {
              state: "PAUSED",
              runStartedAt: null,
              promptKind: null,
              promptAt: null,
              autoPausedAt: action.at,
              autoPauseReason: action.reason,
              reviewPending: true,
            },
    });
    if (n.count !== 1) return;
    const task = await tx.task.findUnique({
      where: { id: timer.taskId },
      select: {
        number: true,
        title: true,
        project: { select: { key: true, workspaceId: true } },
      },
    });
    if (action.type === "prompt") {
      await recordEvent(tx, {
        orgId: timer.orgId,
        workspaceId: task?.project.workspaceId ?? null,
        actorId: null,
        action: "timer.prompt",
        entityType: "task",
        entityId: timer.taskId,
        changes: { kind: action.kind, userId: timer.userId },
        source: "SYSTEM",
        notify: [timer.userId],
      });
      return;
    }
    await closeSegment(tx, timer.userId, timer.taskId, action.at);
    await recordEvent(tx, {
      orgId: timer.orgId,
      workspaceId: task?.project.workspaceId ?? null,
      actorId: null,
      action: "timer.auto_pause",
      entityType: "task",
      entityId: timer.taskId,
      changes: { reason: action.reason, at: action.at.toISOString(), userId: timer.userId },
      source: "SYSTEM",
      notify: [timer.userId],
    });
    const why = {
      IDLE: "no activity was seen",
      LONG_RUN: "“Still working?” wasn’t answered",
      END_OF_DAY: "the working day ended",
      MAX_RUN: "it reached the longest allowed run",
    }[action.reason];
    await notify(tx, {
      orgId: timer.orgId,
      kind: "timer_auto_paused",
      recipients: [timer.userId],
      workspaceId: task?.project.workspaceId ?? null,
      taskId: timer.taskId,
      title: `Your timer on ${task ? `${task.project.key}-${task.number}` : "a task"} was paused`,
      body: `Paused because ${why}. Keep or discard the time since your last activity.`,
      url: `/tasks/${timer.taskId}`,
    });
    await checkEstimate(tx, timer.taskId, action.at);
  });
  return action.type;
}

/** Worker job: every running timer, every minute. */
export async function runForgottenTimers(now = new Date(), db: PrismaClient = prisma) {
  const running = await db.timer.findMany({ where: { state: "RUNNING" }, take: 5000 });
  let acted = 0;
  for (const t of running) {
    try {
      if ((await checkTimer(db, t, now)) !== "none") acted++;
    } catch (err) {
      console.error(
        JSON.stringify({
          level: "error",
          msg: "timer check failed",
          timerId: t.id,
          err: String(err),
        }),
      );
    }
  }
  return acted;
}

// ------------------------------------------------------------------ estimate thresholds (§5.5)

/**
 * Notify the accountable assignee and the workspace's managers when logged time reaches 80% and
 * 100% of the estimate. Each threshold fires once per estimate version (a new estimate can
 * fire again), de-duplicated by a task reminder row.
 */
export async function checkEstimate(tx: Prisma.TransactionClient, taskId: string, now: Date) {
  const t = await tx.task.findUnique({
    where: { id: taskId },
    select: {
      orgId: true,
      number: true,
      title: true,
      estimateCurrentMin: true,
      estimateVersion: true,
      accountableAssigneeId: true,
      deletedAt: true,
      project: { select: { key: true, workspaceId: true } },
    },
  });
  if (!t || t.deletedAt || !t.estimateCurrentMin) return;
  const logged = await taskLoggedMs(tx, taskId, now);
  const reached = ([80, 100] as const).filter(
    (p) => logged >= (t.estimateCurrentMin! * MIN * p) / 100,
  );
  if (!reached.length || !(await trackingForTask(tx, taskId))) return;
  for (const p of reached) {
    const made = await tx.taskReminder.createMany({
      data: [{ taskId, kind: `estimate:${p}:v${t.estimateVersion}`, dueAt: new Date(0) }],
      skipDuplicates: true,
    });
    if (made.count !== 1) continue;
    // Reaching 100% at once doesn't also announce 80%.
    if (p === 80 && reached.includes(100)) continue;
    const managers = await tx.workspaceMembership.findMany({
      where: { workspaceId: t.project.workspaceId, role: "MANAGER" },
      select: { userId: true },
    });
    await notify(tx, {
      orgId: t.orgId,
      kind: "estimate_threshold",
      recipients: [t.accountableAssigneeId, ...managers.map((m) => m.userId)],
      workspaceId: t.project.workspaceId,
      taskId,
      title:
        p === 100
          ? `${t.project.key}-${t.number} has used its whole estimate`
          : `${t.project.key}-${t.number} has used 80% of its estimate`,
      body: t.title,
      url: `/tasks/${taskId}`,
    });
  }
}

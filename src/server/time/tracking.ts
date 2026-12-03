/**
 * Whether time tracking applies (SPEC.md §5.1): Task > User > Workspace > Global, most
 * specific wins. For a task with several assignees it applies if it resolves ON for any of
 * them. Only Admins set the first three; Workspace Managers and Admins set the task override.
 * Every change is audited.
 */
import type { Prisma, TaskTracking, TrackingMode } from "@prisma/client";
import { resolveTracking, trackingAppliesToTask, type OnOffInherit } from "@/lib/domain/tracking";
import { isUuid } from "../access";
import { recordEvent } from "../audit";
import { prisma } from "../db";
import type { CurrentUser } from "../session";
import { allowed, loadTaskContext } from "../task-context";

type Db = Prisma.TransactionClient | typeof prisma;

const oii = (m: TrackingMode | null | undefined): OnOffInherit => m ?? "INHERIT";
const isAdmin = (u: CurrentUser) => u.orgRole === "ADMIN" || u.orgRole === "SUPER_ADMIN";

/** Does tracking apply to this task (with any of its assignees)? */
export async function trackingForTask(db: Db, taskId: string): Promise<boolean> {
  const t = await db.task.findUnique({
    where: { id: taskId },
    select: {
      orgId: true,
      tracking: true,
      project: { select: { workspace: { select: { tracking: true } } } },
      assignees: { select: { user: { select: { tracking: true } } } },
    },
  });
  if (!t) return false;
  const org = await db.organization.findUnique({
    where: { id: t.orgId },
    select: { trackingDefault: true },
  });
  return trackingAppliesToTask(
    {
      global: org?.trackingDefault ?? "ON",
      workspace: oii(t.project.workspace.tracking),
      task: t.tracking ?? "INHERIT",
    },
    t.assignees.map((a) => oii(a.user.tracking)),
  );
}

/** trackingForTask for many tasks in two queries (staleness, attention). */
export async function trackingForTasks(db: Db, taskIds: readonly string[]): Promise<Set<string>> {
  const tasks = await db.task.findMany({
    where: { id: { in: [...taskIds] } },
    select: {
      id: true,
      orgId: true,
      tracking: true,
      project: { select: { workspace: { select: { tracking: true } } } },
      assignees: { select: { user: { select: { tracking: true } } } },
    },
  });
  const orgs = new Map(
    (
      await db.organization.findMany({
        where: { id: { in: [...new Set(tasks.map((t) => t.orgId))] } },
        select: { id: true, trackingDefault: true },
      })
    ).map((o) => [o.id, o.trackingDefault]),
  );
  const on = new Set<string>();
  for (const t of tasks)
    if (
      trackingAppliesToTask(
        {
          global: orgs.get(t.orgId) ?? "ON",
          workspace: oii(t.project.workspace.tracking),
          task: t.tracking ?? "INHERIT",
        },
        t.assignees.map((a) => oii(a.user.tracking)),
      )
    )
      on.add(t.id);
  return on;
}

export interface WhoIsTrackedRow {
  id: string;
  name: string;
  personal: OnOffInherit;
  on: boolean;
  decidedBy: "task" | "user" | "workspace" | "global";
}

export interface TrackingSettingsView {
  global: TrackingMode;
  workspaces: { id: string; name: string; tracking: OnOffInherit }[];
  idleMinutes: number;
  longRunMinutes: number;
  maxRunMinutes: number;
  timesheetApproval: boolean;
  holidays: { date: string; name: string }[];
}

/** Admin "Time tracking" section. Restricted workspaces appear only to their members (§2.2). */
export async function trackingSettings(user: CurrentUser): Promise<TrackingSettingsView | null> {
  if (!isAdmin(user)) return null;
  const [org, workspaces, holidays] = await Promise.all([
    prisma.organization.findUniqueOrThrow({ where: { id: user.orgId } }),
    prisma.workspace.findMany({
      where: {
        orgId: user.orgId,
        archivedAt: null,
        OR: [{ visibility: { not: "RESTRICTED" } }, { memberships: { some: { userId: user.id } } }],
      },
      orderBy: { name: "asc" },
      select: { id: true, name: true, tracking: true },
    }),
    prisma.holiday.findMany({ where: { orgId: user.orgId }, orderBy: { date: "asc" } }),
  ]);
  return {
    global: org.trackingDefault,
    workspaces: workspaces.map((w) => ({ id: w.id, name: w.name, tracking: oii(w.tracking) })),
    idleMinutes: org.idleMinutes,
    longRunMinutes: org.longRunMinutes,
    maxRunMinutes: org.maxRunMinutes,
    timesheetApproval: org.timesheetApproval,
    holidays: holidays.map((h) => ({ date: h.date, name: h.name })),
  };
}

/** "Who is tracked" in one workspace: the resolved result per person and which setting decided. */
export async function whoIsTracked(
  user: CurrentUser,
  workspaceId: string,
): Promise<WhoIsTrackedRow[] | null> {
  if (!isAdmin(user) || !isUuid(workspaceId)) return null;
  const ws = await prisma.workspace.findFirst({
    where: {
      id: workspaceId,
      orgId: user.orgId,
      OR: [{ visibility: { not: "RESTRICTED" } }, { memberships: { some: { userId: user.id } } }],
    },
  });
  if (!ws) return null;
  const [org, people] = await Promise.all([
    prisma.organization.findUniqueOrThrow({ where: { id: user.orgId } }),
    prisma.user.findMany({
      where: { orgId: user.orgId, deactivatedAt: null, orgRole: { not: "GUEST" } },
      orderBy: { name: "asc" },
      select: { id: true, name: true, tracking: true },
    }),
  ]);
  return people.map((p) => {
    const r = resolveTracking({
      global: org.trackingDefault,
      workspace: oii(ws.tracking),
      user: oii(p.tracking),
      task: "INHERIT",
    });
    return { id: p.id, name: p.name, personal: oii(p.tracking), ...r };
  });
}

type Result = { ok: true } | { ok: false; error: string };
const forbidden: Result = { ok: false, error: "Only Admins can change time-tracking settings." };
const toMode = (v: unknown): TrackingMode | null | undefined =>
  v === "ON" || v === "OFF" ? v : v === "INHERIT" ? null : undefined;

export async function setTracking(
  user: CurrentUser,
  input: { scope: "global" | "workspace" | "user"; id?: string; value: string },
): Promise<Result> {
  if (!isAdmin(user)) return forbidden;
  const value = toMode(input.value);
  if (value === undefined || (input.scope === "global" && value === null))
    return { ok: false, error: "Choose On, Off or Inherit." };
  return prisma.$transaction(async (tx) => {
    let from: string;
    let entityType = "organization";
    let entityId = user.orgId;
    let workspaceId: string | null = null;
    if (input.scope === "global") {
      const org = await tx.organization.findUniqueOrThrow({ where: { id: user.orgId } });
      from = org.trackingDefault;
      await tx.organization.update({
        where: { id: user.orgId },
        data: { trackingDefault: value! },
      });
    } else if (input.scope === "workspace") {
      const ws =
        input.id && isUuid(input.id)
          ? await tx.workspace.findFirst({
              where: {
                id: input.id,
                orgId: user.orgId,
                OR: [
                  { visibility: { not: "RESTRICTED" } },
                  { memberships: { some: { userId: user.id } } },
                ],
              },
            })
          : null;
      if (!ws) return { ok: false, error: "This workspace doesn’t exist." } as Result;
      from = ws.tracking ?? "INHERIT";
      await tx.workspace.update({ where: { id: ws.id }, data: { tracking: value } });
      entityType = "workspace";
      entityId = ws.id;
      workspaceId = ws.id;
    } else {
      const u =
        input.id && isUuid(input.id)
          ? await tx.user.findFirst({ where: { id: input.id, orgId: user.orgId } })
          : null;
      if (!u) return { ok: false, error: "This person doesn’t exist." } as Result;
      from = u.tracking ?? "INHERIT";
      await tx.user.update({ where: { id: u.id }, data: { tracking: value } });
      entityType = "user";
      entityId = u.id;
    }
    await recordEvent(tx, {
      orgId: user.orgId,
      workspaceId,
      actorId: user.id,
      action: "tracking.update",
      entityType,
      entityId,
      changes: { scope: input.scope, tracking: { from, to: value ?? "INHERIT" } },
      source: "WEB",
    });
    return { ok: true } as Result;
  });
}

/** Admin: forgotten-timer limits, the timesheet flow and holidays (§5.4, §5.6, §11). */
export async function saveTimeRules(
  user: CurrentUser,
  input: {
    idleMinutes?: number;
    longRunMinutes?: number;
    maxRunMinutes?: number;
    timesheetApproval?: boolean;
    holidays?: { date: string; name: string }[];
  },
): Promise<Result> {
  if (!isAdmin(user)) return forbidden;
  const int = (v: unknown, lo: number, hi: number) =>
    Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi;
  if (input.idleMinutes !== undefined && !int(input.idleMinutes, 5, 240))
    return { ok: false, error: "Idle time must be between 5 and 240 minutes." };
  if (input.longRunMinutes !== undefined && !int(input.longRunMinutes, 30, 600))
    return { ok: false, error: "“Still working?” must be between 30 and 600 minutes." };
  if (input.maxRunMinutes !== undefined && !int(input.maxRunMinutes, 60, 960))
    return { ok: false, error: "The longest run must be between 1 and 16 hours." };
  const holidays = input.holidays?.filter((h) => /^\d{4}-\d{2}-\d{2}$/.test(h.date));
  if (holidays && holidays.some((h) => !h.name?.trim()))
    return { ok: false, error: "Give each holiday a name." };
  await prisma.$transaction(async (tx) => {
    await tx.organization.update({
      where: { id: user.orgId },
      data: {
        idleMinutes: input.idleMinutes,
        longRunMinutes: input.longRunMinutes,
        maxRunMinutes: input.maxRunMinutes,
        timesheetApproval: input.timesheetApproval,
      },
    });
    if (holidays) {
      await tx.holiday.deleteMany({ where: { orgId: user.orgId } });
      await tx.holiday.createMany({
        data: [...new Map(holidays.map((h) => [h.date, h])).values()].map((h) => ({
          orgId: user.orgId,
          date: h.date,
          name: h.name.trim().slice(0, 80),
        })),
      });
    }
    await recordEvent(tx, {
      orgId: user.orgId,
      actorId: user.id,
      action: "tracking.rules",
      entityType: "organization",
      entityId: user.orgId,
      changes: input as Prisma.InputJsonValue,
      source: "WEB",
    });
  });
  return { ok: true };
}

/** Workspace Managers and Admins set a task's override (§5.1). */
export async function setTaskTracking(
  user: CurrentUser,
  taskId: string,
  value: string,
): Promise<Result> {
  const t = await loadTaskContext(user, taskId);
  if (!t) return { ok: false, error: "This task doesn’t exist." };
  if (!allowed(user, "task.setTrackingOverride", t))
    return { ok: false, error: "Only workspace managers can change tracking for a task." };
  const next: TaskTracking | null =
    value === "REQUIRED" || value === "NOT_REQUIRED" ? value : value === "INHERIT" ? null : null;
  if (!["REQUIRED", "NOT_REQUIRED", "INHERIT"].includes(value))
    return { ok: false, error: "Choose Required, Not required or Inherit." };
  await prisma.$transaction(async (tx) => {
    await tx.task.update({
      where: { id: t.id },
      data: { tracking: next, version: { increment: 1 } },
    });
    await recordEvent(tx, {
      orgId: t.orgId,
      workspaceId: t.project.workspaceId,
      actorId: user.id,
      action: "task.update",
      entityType: "task",
      entityId: t.id,
      changes: { tracking: { from: t.tracking ?? "INHERIT", to: next ?? "INHERIT" } },
      source: "WEB",
    });
  });
  return { ok: true };
}

/**
 * Transparency and privacy (SPEC.md §6.1, §6.2, §6.3): the organisation's activity switches,
 * staleness thresholds and retention; approved leave; the onboarding notice; each person's
 * "My data" page and export; and erasure, which replaces a person's identity with a pseudonym
 * while their audit rows stay.
 */
import type { Prisma } from "@prisma/client";
import { activitySettings, canSeePersonActivity, type OrgActivitySettings } from "./activity";
import { recordEvent } from "./audit";
import { prisma } from "./db";
import type { CurrentUser } from "./session";

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };
const isAdmin = (u: CurrentUser) => u.orgRole === "ADMIN" || u.orgRole === "SUPER_ADMIN";
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export async function saveActivitySettings(
  user: CurrentUser,
  input: Partial<OrgActivitySettings>,
): Promise<Result> {
  if (!isAdmin(user)) return { ok: false, error: "Only Admins can change these settings." };
  const days = (v: unknown) =>
    v === null || (Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 365);
  for (const k of ["staleNotOpenedDays", "staleNoUpdateDays", "staleNoTimeDays"] as const)
    if (input[k] !== undefined && !days(input[k]))
      return { ok: false, error: "Staleness thresholds are 1 to 365 working days, or off." };
  if (
    input.auditRetentionDays !== undefined &&
    !(
      Number.isInteger(input.auditRetentionDays) &&
      input.auditRetentionDays >= 365 &&
      input.auditRetentionDays <= 3650
    )
  )
    return { ok: false, error: "Keep the audit log for between 365 and 3,650 days." };
  if (
    input.activityRetentionDays !== undefined &&
    !(
      Number.isInteger(input.activityRetentionDays) &&
      input.activityRetentionDays >= 30 &&
      input.activityRetentionDays <= 1825
    )
  )
    return { ok: false, error: "Keep activity signals for between 30 and 1,825 days." };
  const before = await activitySettings(prisma, user.orgId);
  const data: Prisma.OrganizationUpdateInput = {};
  const changes: Record<string, { from: unknown; to: unknown }> = {};
  for (const k of Object.keys(before) as (keyof OrgActivitySettings)[]) {
    const v = input[k];
    if (v === undefined || v === before[k]) continue;
    if (
      (k === "viewTracking" || k === "readReceipts" || k === "loginActivity") &&
      typeof v !== "boolean"
    )
      return { ok: false, error: "Choose on or off." };
    (data as Record<string, unknown>)[k] = v;
    changes[k] = { from: before[k], to: v };
  }
  if (Object.keys(changes).length === 0) return { ok: true };
  await prisma.$transaction(async (tx) => {
    await tx.organization.update({ where: { id: user.orgId }, data });
    await recordEvent(tx, {
      orgId: user.orgId,
      actorId: user.id,
      action: "settings.activity",
      entityType: "organization",
      entityId: user.orgId,
      changes: changes as Prisma.InputJsonValue,
      source: "WEB",
    });
  });
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Approved leave (§6.1 staleness ignores it; §11 "holidays and leave").

export interface LeaveRow {
  id: string;
  userId: string;
  name: string;
  start: string;
  end: string;
  note: string | null;
}

export async function listLeave(user: CurrentUser): Promise<LeaveRow[]> {
  if (!isAdmin(user)) return [];
  const rows = await prisma.leave.findMany({
    where: { orgId: user.orgId, endDate: { gte: new Date().toISOString().slice(0, 10) } },
    orderBy: { startDate: "asc" },
    take: 200,
  });
  const names = new Map(
    (
      await prisma.user.findMany({
        where: { id: { in: rows.map((r) => r.userId) } },
        select: { id: true, name: true },
      })
    ).map((u) => [u.id, u.name]),
  );
  return rows.map((r) => ({
    id: r.id,
    userId: r.userId,
    name: names.get(r.userId) ?? "Someone",
    start: r.startDate,
    end: r.endDate,
    note: r.note,
  }));
}

export async function addLeave(
  user: CurrentUser,
  input: { userId: string; start: string; end: string; note?: string },
): Promise<Result> {
  if (!isAdmin(user)) return { ok: false, error: "Only Admins can record leave." };
  if (!DAY.test(input.start) || !DAY.test(input.end))
    return { ok: false, error: "Choose the first and last day." };
  if (input.end < input.start)
    return { ok: false, error: "The last day can’t be before the first." };
  const person = await prisma.user.findFirst({
    where: { id: input.userId, orgId: user.orgId },
    select: { id: true },
  });
  if (!person) return { ok: false, error: "Choose a person." };
  await prisma.$transaction(async (tx) => {
    const l = await tx.leave.create({
      data: {
        orgId: user.orgId,
        userId: person.id,
        startDate: input.start,
        endDate: input.end,
        note: input.note?.trim().slice(0, 200) || null,
        createdById: user.id,
      },
    });
    await recordEvent(tx, {
      orgId: user.orgId,
      actorId: user.id,
      action: "leave.add",
      entityType: "user",
      entityId: person.id,
      changes: { leaveId: l.id, start: input.start, end: input.end },
      source: "WEB",
    });
  });
  return { ok: true };
}

export async function removeLeave(user: CurrentUser, id: string): Promise<Result> {
  if (!isAdmin(user)) return { ok: false, error: "Only Admins can change leave." };
  const l = await prisma.leave.findFirst({ where: { id, orgId: user.orgId } });
  if (!l) return { ok: false, error: "That leave was already removed." };
  await prisma.$transaction(async (tx) => {
    await tx.leave.delete({ where: { id } });
    await recordEvent(tx, {
      orgId: user.orgId,
      actorId: user.id,
      action: "leave.remove",
      entityType: "user",
      entityId: l.userId,
      changes: { start: l.startDate, end: l.endDate },
      source: "WEB",
    });
  });
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Onboarding notice (§6.2).

export async function acknowledgePrivacyNotice(user: CurrentUser): Promise<void> {
  await prisma.user.updateMany({
    where: { id: user.id, privacyNoticeAt: null },
    data: { privacyNoticeAt: new Date() },
  });
}

// ---------------------------------------------------------------------------
// "My data" (§6.2): what is recorded about the person, and an export of it.

export interface MyData {
  settings: Pick<OrgActivitySettings, "viewTracking" | "readReceipts" | "loginActivity">;
  profile: {
    name: string;
    email: string;
    role: string;
    timezone: string;
    manager: string | null;
    workspaces: { name: string; role: string }[];
    createdAt: string;
  };
  activity: { lastLoginAt: string | null; lastActiveAt: string | null };
  taskViews: { count: number; recent: { key: string; title: string; at: string }[] };
  time: { entries: number; minutes: number };
  comments: number;
  /** What the audit log records about things the person did, newest first. */
  actions: {
    at: string;
    action: string;
    source: string;
    ip: string | null;
    device: string | null;
  }[];
  actionCount: number;
  whoSees: string[];
}

export async function myData(user: CurrentUser): Promise<MyData> {
  const [settings, me, act, viewCount, views, time, comments, actions, actionCount] =
    await Promise.all([
      activitySettings(prisma, user.orgId),
      prisma.user.findUniqueOrThrow({
        where: { id: user.id },
        select: {
          name: true,
          email: true,
          orgRole: true,
          timezone: true,
          createdAt: true,
          reportingManager: { select: { name: true } },
          memberships: { select: { role: true, workspace: { select: { name: true } } } },
        },
      }),
      prisma.userActivity.findUnique({ where: { userId: user.id } }),
      prisma.taskView.count({ where: { userId: user.id } }),
      prisma.taskView.findMany({
        where: { userId: user.id },
        orderBy: { lastAt: "desc" },
        take: 10,
        select: {
          lastAt: true,
          taskId: true,
        },
      }),
      prisma.timeEntry.findMany({
        where: { userId: user.id, deletedAt: null, endedAt: { not: null } },
        select: { startedAt: true, endedAt: true },
      }),
      prisma.comment.count({ where: { authorId: user.id, deletedAt: null } }),
      prisma.auditLog.findMany({
        where: { orgId: user.orgId, actorId: user.id },
        orderBy: { createdAt: "desc" },
        take: 25,
        select: { createdAt: true, action: true, source: true, ip: true, userAgent: true },
      }),
      prisma.auditLog.count({ where: { orgId: user.orgId, actorId: user.id } }),
    ]);
  const tasks = await prisma.task.findMany({
    where: { id: { in: views.map((v) => v.taskId) } },
    select: { id: true, title: true, number: true, project: { select: { key: true } } },
  });
  const tmap = new Map(tasks.map((t) => [t.id, t]));
  const minutes = time.reduce(
    (s, e) => s + Math.round((e.endedAt!.getTime() - e.startedAt.getTime()) / 60_000),
    0,
  );
  return {
    settings: {
      viewTracking: settings.viewTracking,
      readReceipts: settings.readReceipts,
      loginActivity: settings.loginActivity,
    },
    profile: {
      name: me.name,
      email: me.email,
      role: me.orgRole,
      timezone: me.timezone,
      manager: me.reportingManager?.name ?? null,
      workspaces: me.memberships.map((m) => ({ name: m.workspace.name, role: m.role })),
      createdAt: me.createdAt.toISOString(),
    },
    activity: {
      lastLoginAt: act?.lastLoginAt?.toISOString() ?? null,
      lastActiveAt: act?.lastActiveAt?.toISOString() ?? null,
    },
    taskViews: {
      count: viewCount,
      recent: views.flatMap((v) => {
        const t = tmap.get(v.taskId);
        return t
          ? [{ key: `${t.project.key}-${t.number}`, title: t.title, at: v.lastAt.toISOString() }]
          : [];
      }),
    },
    time: { entries: time.length, minutes },
    comments,
    actions: actions.map((a) => ({
      at: a.createdAt.toISOString(),
      action: a.action,
      source: a.source,
      ip: a.ip,
      device: a.userAgent,
    })),
    actionCount,
    whoSees: [
      "Admins, except for restricted workspaces they are not in",
      "Managers of the workspaces you belong to",
      ...(me.reportingManager
        ? [`People above you in the reporting line, starting with ${me.reportingManager.name}`]
        : []),
    ],
  };
}

/** The full export behind "Download my data" (JSON). Audited. */
export async function myDataExport(user: CurrentUser) {
  const [summary, views, entries, comments, actions] = await Promise.all([
    myData(user),
    prisma.taskView.findMany({ where: { userId: user.id }, orderBy: { lastAt: "desc" } }),
    prisma.timeEntry.findMany({
      where: { userId: user.id },
      orderBy: { startedAt: "desc" },
      select: {
        taskId: true,
        startedAt: true,
        endedAt: true,
        source: true,
        state: true,
        note: true,
        deletedAt: true,
      },
    }),
    prisma.comment.findMany({
      where: { authorId: user.id },
      orderBy: { createdAt: "desc" },
      select: { taskId: true, createdAt: true, bodyText: true, visibility: true, deletedAt: true },
    }),
    prisma.auditLog.findMany({
      where: { orgId: user.orgId, actorId: user.id },
      orderBy: { createdAt: "desc" },
      take: 10_000,
      select: {
        createdAt: true,
        action: true,
        entityType: true,
        entityId: true,
        source: true,
        ip: true,
        userAgent: true,
      },
    }),
  ]);
  await prisma.$transaction((tx) =>
    recordEvent(tx, {
      orgId: user.orgId,
      actorId: user.id,
      action: "me.export",
      entityType: "user",
      entityId: user.id,
      source: "WEB",
    }),
  );
  // §15: punches with their place and phone. Photos are listed, and can be seen in the app.
  const own = { where: { userId: user.id } };
  const [days, phones, corrections, permits, photos] = await Promise.all([
    prisma.attendanceDay.findMany({
      ...own,
      orderBy: { date: "desc" },
      select: {
        date: true,
        timezone: true,
        state: true,
        lateMin: true,
        earlyLeaveMin: true,
        lunchMin: true,
        workedMin: true,
        overtimeMin: true,
        punches: {
          orderBy: { at: "asc" },
          select: {
            id: true,
            type: true,
            at: true,
            source: true,
            latitude: true,
            longitude: true,
            accuracyM: true,
            distanceM: true,
            ip: true,
            userAgent: true,
            flags: true,
            reviewState: true,
            supersededById: true,
          },
        },
      },
    }),
    prisma.attendanceDevice.findMany({
      ...own,
      orderBy: { createdAt: "desc" },
      select: { label: true, userAgent: true, state: true, createdAt: true, lastUsedAt: true },
    }),
    prisma.attendanceCorrection.findMany({
      ...own,
      orderBy: { createdAt: "desc" },
      select: {
        date: true,
        type: true,
        at: true,
        reason: true,
        state: true,
        comment: true,
        createdAt: true,
      },
    }),
    prisma.fieldPermit.findMany({
      ...own,
      orderBy: { startDate: "desc" },
      select: { startDate: true, endDate: true, reason: true, revokedAt: true },
    }),
    prisma.attendancePhoto.findMany({ ...own, select: { punchId: true, expiresAt: true } }),
  ]);
  return {
    exportedAt: new Date().toISOString(),
    profile: summary.profile,
    activity: summary.activity,
    taskViews: views.map((v) => ({
      taskId: v.taskId,
      firstOpened: v.firstAt,
      lastOpened: v.lastAt,
      views: v.views,
    })),
    timeEntries: entries,
    comments,
    attendance: { days, phones, corrections, permits, photos },
    auditLog: actions,
  };
}

/** Person-level signals for someone else (managers' view), or null when not allowed. */
export async function personActivity(viewer: CurrentUser, personId: string) {
  const settings = await activitySettings(prisma, viewer.orgId);
  if (!settings.loginActivity) return null;
  if (!(await canSeePersonActivity(viewer, personId))) return null;
  const a = await prisma.userActivity.findUnique({ where: { userId: personId } });
  return {
    lastLoginAt: a?.lastLoginAt?.toISOString() ?? null,
    lastActiveAt: a?.lastActiveAt?.toISOString() ?? null,
  };
}

// ---------------------------------------------------------------------------
// Erasure (§6.3): identity replaced by a pseudonym; audit rows stay.

export async function erasePerson(user: CurrentUser, personId: string): Promise<Result> {
  if (user.orgRole !== "SUPER_ADMIN")
    return { ok: false, error: "Only the Super Admin can erase a person." };
  const p = await prisma.user.findFirst({
    where: { id: personId, orgId: user.orgId },
    select: { id: true, deactivatedAt: true, erasedAt: true },
  });
  if (!p) return { ok: false, error: "That person doesn’t exist." };
  if (p.erasedAt) return { ok: false, error: "This person has already been erased." };
  if (!p.deactivatedAt) return { ok: false, error: "Deactivate the person before erasing them." };
  const pseudonym = `Former user ${p.id.slice(0, 4).toUpperCase()}`;
  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: p.id },
      data: {
        name: pseudonym,
        email: `erased-${p.id}@erased.invalid`,
        image: null,
        erasedAt: new Date(),
      },
    });
    await tx.session.deleteMany({ where: { userId: p.id } });
    await tx.account.deleteMany({ where: { userId: p.id } });
    await tx.twoFactor.deleteMany({ where: { userId: p.id } });
    await tx.pushSubscription.deleteMany({ where: { userId: p.id } });
    await tx.userActivity.deleteMany({ where: { userId: p.id } });
    // §15.9: attendance photos and the phone's passkey go; the punches stay, like audit rows.
    await tx.attendancePhoto.deleteMany({ where: { userId: p.id } });
    await tx.attendanceDevice.deleteMany({ where: { userId: p.id } });
    await tx.attendanceChallenge.deleteMany({ where: { userId: p.id } });
    await tx.attendanceCorrection.deleteMany({ where: { userId: p.id } });
    await tx.fieldPermit.deleteMany({ where: { userId: p.id } });
    await tx.taskView.deleteMany({ where: { userId: p.id } });
    await tx.leave.deleteMany({ where: { userId: p.id } });
    await recordEvent(tx, {
      orgId: user.orgId,
      actorId: user.id,
      action: "user.erase",
      entityType: "user",
      entityId: p.id,
      changes: { pseudonym },
      source: "WEB",
    });
  });
  return { ok: true };
}

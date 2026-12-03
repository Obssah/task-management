/**
 * Personal calendar feed (SPEC.md §10): the tasks assigned to you with a due date, as an ICS
 * subscription that Google Calendar, Outlook and Apple Calendar all accept, with no OAuth.
 *
 * Calendar apps can't send headers, so the link itself is the credential: 256 random bits,
 * stored only as a SHA-256, shown once, reset or removed at any time, and gone when the person
 * is deactivated. It shows only what its owner can see now, minus Restricted workspaces the
 * Super Admin hasn't opened to calendars.
 */
import { createHash, randomBytes } from "node:crypto";
import { buildIcs, type IcsEvent } from "@/lib/domain/ics";
import { localDate } from "@/lib/domain/timer";
import { taskWhere } from "../access";
import { recordEvent } from "../audit";
import type { CurrentUser } from "../current-user";
import { prisma } from "../db";
import { isEnabled } from "../flags";
import { integrationUser } from "./actor";

const hash = (t: string) => createHash("sha256").update(t).digest("hex");
const TOKEN = /^cal_[A-Za-z0-9_-]{43}$/;
const PAST_DAYS = 30;
const MAX_EVENTS = 1000;

export async function feedStatus(user: CurrentUser) {
  const [on, feed] = await Promise.all([
    isEnabled(user.orgId, "calendar"),
    prisma.calendarFeed.findUnique({ where: { userId: user.id } }),
  ]);
  return {
    on: on && user.orgRole !== "GUEST",
    exists: !!feed,
    createdAt: feed?.createdAt.toISOString() ?? null,
    lastUsedAt: feed?.lastUsedAt?.toISOString() ?? null,
  };
}

/** Make a new link (replacing any old one, which stops working). Returns it once. */
export async function resetFeed(
  user: CurrentUser,
  appUrl: string,
): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  if (user.orgRole === "GUEST")
    return { ok: false, error: "Guests can’t subscribe to a calendar." };
  if (!(await isEnabled(user.orgId, "calendar")))
    return { ok: false, error: "Calendar feeds aren’t turned on for this organisation." };
  const token = `cal_${randomBytes(32).toString("base64url")}`;
  await prisma.$transaction(async (tx) => {
    await tx.calendarFeed.upsert({
      where: { userId: user.id },
      create: { orgId: user.orgId, userId: user.id, hash: hash(token) },
      update: { hash: hash(token), createdAt: new Date(), lastUsedAt: null },
    });
    await recordEvent(tx, {
      orgId: user.orgId,
      actorId: user.id,
      action: "calendar.reset",
      entityType: "user",
      entityId: user.id,
      source: "WEB",
    });
  });
  return { ok: true, url: `${appUrl}/api/calendar/${token}.ics` };
}

export async function removeFeed(user: CurrentUser) {
  const { count } = await prisma.calendarFeed.deleteMany({ where: { userId: user.id } });
  if (count)
    await prisma.$transaction((tx) =>
      recordEvent(tx, {
        orgId: user.orgId,
        actorId: user.id,
        action: "calendar.remove",
        entityType: "user",
        entityId: user.id,
        source: "WEB",
      }),
    );
  return count > 0;
}

/** The ICS body for a feed token, or null (unknown, off, or owner deactivated) → 404. */
export async function feedIcs(
  token: string,
  appUrl: string,
  now = new Date(),
): Promise<string | null> {
  if (!TOKEN.test(token)) return null;
  const feed = await prisma.calendarFeed.findUnique({ where: { hash: hash(token) } });
  if (!feed) return null;
  const user = await integrationUser(feed.userId, "calendar");
  if (!user || user.orgRole === "GUEST" || !(await isEnabled(user.orgId, "calendar"))) return null;
  const tasks = await prisma.task.findMany({
    where: {
      ...taskWhere(user.actor),
      assignees: { some: { userId: user.id } },
      dueAt: { gte: new Date(now.getTime() - PAST_DAYS * 86_400_000) },
      status: { category: { not: "CANCELLED" } },
    },
    select: {
      id: true,
      number: true,
      title: true,
      dueAt: true,
      dueHasTime: true,
      updatedAt: true,
      status: { select: { name: true, category: true } },
      project: { select: { key: true, name: true, workspace: { select: { timezone: true } } } },
    },
    orderBy: { dueAt: "asc" },
    take: MAX_EVENTS,
  });
  const host = new URL(appUrl).host;
  const events: IcsEvent[] = tasks.map((t) => ({
    uid: `task-${t.id}@${host}`,
    title: `${t.project.key}-${t.number} ${t.title}`,
    url: `${appUrl}/tasks/${t.id}`,
    start: t.dueHasTime
      ? { at: t.dueAt! }
      : { date: localDate(t.dueAt!, t.project.workspace.timezone) },
    description: `${t.project.name} · ${t.status.name}\n${appUrl}/tasks/${t.id}`,
    updatedAt: t.updatedAt,
    done: t.status.category === "DONE",
  }));
  // Calendar apps poll; note use at most once an hour.
  if (!feed.lastUsedAt || now.getTime() - feed.lastUsedAt.getTime() > 3600_000)
    await prisma.calendarFeed.update({ where: { id: feed.id }, data: { lastUsedAt: now } });
  return buildIcs(`Tasks due — ${user.name}`, events, now);
}

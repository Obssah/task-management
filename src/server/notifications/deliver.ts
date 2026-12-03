/**
 * Notification delivery, run by the worker (SPEC.md §8.1, §8.2).
 *
 * For each recipient: permission re-check (task, workspace, private comment) → inbox row
 * (collapsing repeats on one task within 2 minutes) → live message to their open tabs →
 * push when no tab is focused and not in quiet hours → email when they asked for it.
 * Every channel attempt is written to the delivery log.
 */
import type { NotificationPriority, PrismaClient } from "@prisma/client";
import type { Redis } from "ioredis";
import {
  COLLAPSE_WINDOW_MS,
  TRIGGERS,
  URGENT_EMAIL_AFTER_MS,
  channelsFor,
  collapsedTitle,
  decidePush,
  deviceMessage,
  isTrigger,
} from "@/lib/domain/notifications";
import { inQuietHours, localParts } from "@/lib/domain/working-time";
import { canSeeComment, canSeeTask, canSeeWorkspace } from "../access";
import type { Mailer } from "../mailer";
import { EVENTS_CHANNEL } from "../outbox-relay";
import type { NotifyPayload } from "./enqueue";
import { anyTabFocused } from "./focus";
import type { PushSender } from "./push";

export interface DeliveryDeps {
  prisma: PrismaClient;
  redis: Redis;
  push: PushSender | null;
  mailer: Mailer;
  appUrl: string;
  now?: () => Date;
}

/** What a tab receives. Only ever sent to the recipient's own room, after the re-check. */
export interface LiveNotification {
  id: string;
  kind: string;
  priority: NotificationPriority;
  title: string;
  body: string;
  url: string;
  count: number;
  followUpRequestId: string | null;
  approvalId: string | null;
}

async function isPrivateComment(prisma: PrismaClient, id: string | null | undefined) {
  if (!id) return false;
  const c = await prisma.comment.findUnique({ where: { id }, select: { visibility: true } });
  return c?.visibility === "PRIVATE";
}

async function stillAllowed(prisma: PrismaClient, userId: string, p: NotifyPayload) {
  if (p.noRecheck) return true;
  if (p.taskId && !(await canSeeTask(prisma, userId, p.taskId))) return false;
  if (!p.taskId && p.workspaceId && !(await canSeeWorkspace(prisma, userId, p.workspaceId)))
    return false;
  if (p.commentId && !(await canSeeComment(prisma, userId, p.commentId))) return false;
  return true;
}

async function isRestricted(prisma: PrismaClient, workspaceId: string | null | undefined) {
  if (!workspaceId) return false;
  const w = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: { visibility: true },
  });
  return w?.visibility === "RESTRICTED";
}

const absolute = (appUrl: string, url: string) =>
  url.startsWith("http") ? url : `${appUrl.replace(/\/$/, "")}${url}`;

export async function deliverNotification(
  deps: DeliveryDeps,
  orgId: string,
  p: NotifyPayload,
): Promise<number> {
  const { prisma } = deps;
  const now = deps.now?.() ?? new Date();
  if (!isTrigger(p.kind)) return 0;
  const priority = TRIGGERS[p.kind].priority as NotificationPriority;
  const restricted = await isRestricted(prisma, p.workspaceId);
  const privateNew = await isPrivateComment(prisma, p.commentId);
  const taskKey = p.taskId
    ? await prisma.task
        .findUnique({
          where: { id: p.taskId },
          select: { number: true, project: { select: { key: true } } },
        })
        .then((t) => (t ? `${t.project.key}-${t.number}` : ""))
    : "";
  let delivered = 0;

  for (const userId of p.recipients) {
    if (!(await stillAllowed(prisma, userId, p))) continue;
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { email: true, timezone: true, deactivatedAt: true },
    });
    if (!user || user.deactivatedAt) continue;

    // Collapse (§8.1). Urgent items stay separate: each one asks for an action. Private-comment
    // notifications never merge with anything, so a later visibility change can't expose them.
    let row = null as Awaited<ReturnType<typeof prisma.notification.findFirst>>;
    if (priority !== "URGENT" && p.taskId && !privateNew) {
      const candidate = await prisma.notification.findFirst({
        where: {
          userId,
          taskId: p.taskId,
          readAt: null,
          priority: { not: "URGENT" },
          updatedAt: { gte: new Date(now.getTime() - COLLAPSE_WINDOW_MS) },
        },
        orderBy: { updatedAt: "desc" },
      });
      if (candidate && !(await isPrivateComment(prisma, candidate.commentId))) row = candidate;
    }

    let collapsed = false;
    if (row) {
      collapsed = true;
      const count = row.count + 1;
      row = await prisma.notification.update({
        where: { id: row.id },
        data: {
          count,
          kind: p.kind,
          title: collapsedTitle(count, taskKey, p.title),
          body: p.title,
          url: p.url,
          commentId: row.commentId ?? p.commentId ?? null,
          priority: priority === "NORMAL" || row.priority === "NORMAL" ? "NORMAL" : "LOW",
          updatedAt: now,
        },
      });
    } else {
      row = await prisma.notification.create({
        data: {
          orgId,
          userId,
          kind: p.kind,
          priority,
          workspaceId: p.workspaceId ?? null,
          taskId: p.taskId ?? null,
          commentId: p.commentId ?? null,
          followUpRequestId: p.followUpRequestId ?? null,
          approvalId: p.approvalId ?? null,
          actorId: p.actorId ?? null,
          title: p.title.slice(0, 200),
          body: p.body ?? "",
          url: p.url,
          createdAt: now,
          updatedAt: now,
        },
      });
    }
    delivered++;
    const log = (channel: string, status: string, detail?: string) =>
      prisma.notificationDelivery.create({
        data: { orgId, notificationId: row!.id, channel, status, detail: detail ?? null },
      });
    await log("inbox", collapsed ? "collapsed" : "sent");

    // Live to the person's open tabs; the focused tab shows it, the others stay silent.
    const live: LiveNotification = {
      id: row.id,
      kind: row.kind,
      priority: row.priority,
      title: row.title,
      body: row.body,
      url: row.url,
      count: row.count,
      followUpRequestId: row.followUpRequestId,
      approvalId: row.approvalId,
    };
    await deps.redis.publish(
      EVENTS_CHANNEL,
      JSON.stringify({
        auditId: row.id,
        action: "notification",
        entityType: "notification",
        entityId: row.id,
        workspaceId: null,
        recipients: [userId],
        notification: live,
      }),
    );
    await log("realtime", "sent");
    if (collapsed) continue; // one push/email per collapsed group

    const [settings, orgDefault, subs, focused] = await Promise.all([
      prisma.notificationSettings.findUnique({ where: { userId } }),
      prisma.orgNotificationDefault.findUnique({ where: { orgId_kind: { orgId, kind: p.kind } } }),
      prisma.pushSubscription.findMany({ where: { userId } }),
      anyTabFocused(deps.redis, userId, now.getTime()),
    ]);
    const channels = channelsFor(
      p.kind,
      settings?.channels as Record<string, { push?: boolean; email?: boolean }> | null,
      orgDefault,
    );
    const msg = deviceMessage(row, restricted);

    const decision = decidePush({
      priority,
      enabled: channels.push && deps.push !== null,
      anyTabFocused: focused,
      quiet: inQuietHours(now, user.timezone, settings?.quietStartMin, settings?.quietEndMin),
      subscriptions: subs.length,
    });
    if (decision.send && deps.push) {
      let ok = 0;
      for (const s of subs) {
        const r = await deps.push.send(s, {
          ...msg,
          url: absolute(deps.appUrl, msg.url),
          tag: row.taskId ?? row.id,
          urgent: priority === "URGENT",
        });
        if (r === "gone") await prisma.pushSubscription.delete({ where: { id: s.id } });
        if (r === "ok") {
          ok++;
          await prisma.pushSubscription.update({
            where: { id: s.id },
            data: { lastSuccessAt: now },
          });
        }
      }
      await log("push", ok > 0 ? "sent" : "failed", `${ok}/${subs.length}`);
      if (ok > 0)
        await prisma.notification.update({ where: { id: row.id }, data: { pushedAt: now } });
    } else {
      await log("push", "skipped", decision.send ? "not_configured" : decision.reason);
    }

    if (channels.email && user.email) {
      await sendEmail(deps, user.email, msg);
      await prisma.notification.update({ where: { id: row.id }, data: { emailedAt: now } });
      await log("email", "sent");
    }
  }
  return delivered;
}

async function sendEmail(
  deps: DeliveryDeps,
  to: string,
  msg: { title: string; body: string; url: string },
) {
  await deps.mailer.send({
    to,
    subject: msg.title,
    text: `${msg.body ? `${msg.body}\n\n` : ""}Open: ${absolute(deps.appUrl, msg.url)}`,
  });
}

/** Re-check an existing row before sending anything about it later (fallbacks, digests). */
async function rowStillVisible(
  prisma: PrismaClient,
  n: {
    userId: string;
    taskId: string | null;
    commentId: string | null;
    workspaceId: string | null;
    kind: string;
  },
) {
  if (n.kind === "access_removed") return true;
  if (n.taskId && !(await canSeeTask(prisma, n.userId, n.taskId))) return false;
  if (!n.taskId && n.workspaceId && !(await canSeeWorkspace(prisma, n.userId, n.workspaceId)))
    return false;
  if (n.commentId && !(await canSeeComment(prisma, n.userId, n.commentId))) return false;
  return true;
}

/** §8.2: unread Urgent items fall back to email after 15 minutes. */
export async function emailUnreadUrgent(deps: DeliveryDeps): Promise<number> {
  const now = deps.now?.() ?? new Date();
  const rows = await deps.prisma.notification.findMany({
    where: {
      priority: "URGENT",
      readAt: null,
      emailedAt: null,
      createdAt: { lte: new Date(now.getTime() - URGENT_EMAIL_AFTER_MS) },
      OR: [{ snoozedUntil: null }, { snoozedUntil: { lte: now } }],
    },
    take: 200,
  });
  let sent = 0;
  for (const n of rows) {
    await deps.prisma.notification.update({ where: { id: n.id }, data: { emailedAt: now } });
    const user = await deps.prisma.user.findUnique({
      where: { id: n.userId },
      select: { email: true, deactivatedAt: true },
    });
    if (!user || user.deactivatedAt || !(await rowStillVisible(deps.prisma, n))) continue;
    await sendEmail(
      deps,
      user.email,
      deviceMessage(n, await isRestricted(deps.prisma, n.workspaceId)),
    );
    await deps.prisma.notificationDelivery.create({
      data: {
        orgId: n.orgId,
        notificationId: n.id,
        channel: "email",
        status: "sent",
        detail: "urgent_fallback",
      },
    });
    sent++;
  }
  return sent;
}

/**
 * §8.1 daily or weekly digest, sent at the start of the person's working day. Items from
 * restricted workspaces are counted, never described.
 */
export async function sendDigests(deps: DeliveryDeps): Promise<number> {
  const now = deps.now?.() ?? new Date();
  const people = await deps.prisma.notificationSettings.findMany({
    where: { digest: { not: "NONE" } },
  });
  let sent = 0;
  for (const s of people) {
    const user = await deps.prisma.user.findUnique({
      where: { id: s.userId },
      select: { email: true, timezone: true, deactivatedAt: true },
    });
    if (!user || user.deactivatedAt) continue;
    const local = localParts(now, user.timezone);
    if (local.minutes < s.workStartMin) continue;
    if (s.digest === "WEEKLY" && local.dow !== 1) continue;
    if (s.lastDigestAt) {
      const last = localParts(s.lastDigestAt, user.timezone).date;
      if (last === local.date) continue;
    }
    const since = s.lastDigestAt ?? new Date(now.getTime() - 7 * 86_400_000);
    const rows = await deps.prisma.notification.findMany({
      where: { userId: s.userId, readAt: null, updatedAt: { gt: since } },
      orderBy: { updatedAt: "desc" },
      take: 50,
    });
    await deps.prisma.notificationSettings.update({
      where: { userId: s.userId },
      data: { lastDigestAt: now },
    });
    const lines: string[] = [];
    let hidden = 0;
    for (const n of rows) {
      if (!(await rowStillVisible(deps.prisma, n))) continue;
      if (await isRestricted(deps.prisma, n.workspaceId)) hidden++;
      else lines.push(`• ${n.title}`);
    }
    if (hidden) lines.push(`• ${hidden} update(s) you can open in the app`);
    if (lines.length === 0) continue;
    await deps.mailer.send({
      to: user.email,
      subject: `Your ${s.digest === "DAILY" ? "daily" : "weekly"} summary: ${lines.length} unread`,
      text: `${lines.join("\n")}\n\nOpen your inbox: ${absolute(deps.appUrl, "/inbox")}`,
    });
    sent++;
  }
  return sent;
}

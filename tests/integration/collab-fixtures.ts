/** Shared set-up for the phase 4 (collaboration) integration tests. */
import { randomUUID } from "node:crypto";
import {
  PrismaClient,
  type OrgRole,
  type WorkspaceRole,
  type WorkspaceVisibility,
} from "@prisma/client";
import { Redis } from "ioredis";
import type { Mail, Mailer } from "@/server/mailer";
import { deliverNotification, type DeliveryDeps } from "@/server/notifications/deliver";
import type { NotifyPayload } from "@/server/notifications/enqueue";
import type { PushMessage, PushOutcome, PushSender, PushTarget } from "@/server/notifications/push";
import { EVENTS_CHANNEL } from "@/server/outbox-relay";
import { loadCurrentUser, type CurrentUser } from "@/server/session";
import * as svc from "@/server/tasks/service";
import { createDefaultWorkflow } from "@/server/workflow";

export const prisma = new PrismaClient();
const redisUrl = process.env.REDIS_URL ?? "redis://localhost:6379";

export interface Harness {
  orgId: string;
  users: Record<string, string>;
  ws: Record<string, { id: string; projectId: string; status: Record<string, string> }>;
  me: (k: string) => Promise<CurrentUser>;
  task: (by: string, wsKey: string, extra?: Partial<svc.CreateTaskInput>) => Promise<string>;
  mail: Mail[];
  pushes: { target: PushTarget; msg: PushMessage }[];
  pushOutcome: { next: PushOutcome };
  /** Live notifications published for the person's tabs, by user id. */
  live: { userId: string; payload: Record<string, unknown> }[];
  deps: DeliveryDeps;
  redis: Redis;
  /** Deliver this org's pending notifications (what the worker does). */
  drain: (now?: Date) => Promise<number>;
  close: () => Promise<void>;
}

export async function setup(
  people: Record<string, { role?: OrgRole; reportsTo?: string; tz?: string }>,
  workspaces: Record<
    string,
    {
      visibility: WorkspaceVisibility;
      members: Record<string, WorkspaceRole>;
      reviewRequired?: boolean;
    }
  >,
): Promise<Harness> {
  const org = await prisma.organization.create({
    // Collaboration tests; time tracking (and its estimate rules) is tested in time.test.ts.
    data: { name: `collab-${randomUUID()}`, require2faRestricted: false, trackingDefault: "OFF" },
  });
  const users: Record<string, string> = {};
  for (const [k, p] of Object.entries(people)) {
    users[k] = (
      await prisma.user.create({
        data: {
          orgId: org.id,
          email: `${k}-${randomUUID()}@collab.test`,
          name: k[0]!.toUpperCase() + k.slice(1),
          orgRole: p.role ?? "MEMBER",
          timezone: p.tz ?? "UTC",
        },
      })
    ).id;
  }
  for (const [k, p] of Object.entries(people))
    if (p.reportsTo)
      await prisma.user.update({
        where: { id: users[k] },
        data: { reportingManagerId: users[p.reportsTo] },
      });
  const ws: Harness["ws"] = {};
  for (const [key, w] of Object.entries(workspaces)) {
    const created = await prisma.workspace.create({
      data: {
        orgId: org.id,
        name: key,
        visibility: w.visibility,
        reviewRequired: !!w.reviewRequired,
      },
    });
    const status = await prisma.$transaction((tx) => createDefaultWorkflow(tx, org.id, created.id));
    await prisma.workspaceMembership.createMany({
      data: Object.entries(w.members).map(([u, role]) => ({
        orgId: org.id,
        workspaceId: created.id,
        userId: users[u]!,
        role,
      })),
    });
    const p = await prisma.project.create({
      data: {
        orgId: org.id,
        workspaceId: created.id,
        name: key,
        key: `${key.toUpperCase().slice(0, 3)}${randomUUID()
          .slice(0, 3)
          .toUpperCase()
          .replace(/[^A-Z]/g, "X")}`,
      },
    });
    ws[key] = { id: created.id, projectId: p.id, status };
  }

  const mail: Mail[] = [];
  const mailer: Mailer = { send: async (m) => void mail.push(m) };
  const pushes: Harness["pushes"] = [];
  const pushOutcome = { next: "ok" as PushOutcome };
  const push: PushSender = {
    send: async (target, msg) => {
      pushes.push({ target, msg });
      return pushOutcome.next;
    },
  };
  const redis = new Redis(redisUrl);
  const sub = new Redis(redisUrl);
  const live: Harness["live"] = [];
  const ids = new Set(Object.values(users));
  await sub.subscribe(EVENTS_CHANNEL);
  sub.on("message", (_c, raw) => {
    const e = JSON.parse(raw) as { recipients: string[]; notification?: Record<string, unknown> };
    if (!e.notification) return;
    for (const r of e.recipients) if (ids.has(r)) live.push({ userId: r, payload: e.notification });
  });
  const deps: DeliveryDeps = { prisma, redis, push, mailer, appUrl: "https://app.test" };
  const me = async (k: string) => (await loadCurrentUser(users[k]!))!;

  return {
    orgId: org.id,
    users,
    ws,
    me,
    task: async (by, wsKey, extra = {}) => {
      const r = await svc.createTask(await me(by), {
        projectId: ws[wsKey]!.projectId,
        title: `t-${randomUUID().slice(0, 6)}`,
        ...extra,
      });
      if (!r.ok) throw new Error(r.error);
      return r.id;
    },
    mail,
    pushes,
    pushOutcome,
    live,
    deps,
    redis,
    drain: async (now) => {
      const rows = await prisma.outbox.findMany({
        where: { orgId: org.id, topic: "notify", status: "PENDING" },
        orderBy: { createdAt: "asc" },
      });
      for (const r of rows) {
        await deliverNotification(
          { ...deps, now: now ? () => now : undefined },
          org.id,
          r.payload as unknown as NotifyPayload,
        );
        await prisma.outbox.update({ where: { id: r.id }, data: { status: "SENT" } });
      }
      // Let the subscriber see what was published.
      await new Promise((res) => setTimeout(res, 50));
      return rows.length;
    },
    close: async () => {
      redis.disconnect();
      sub.disconnect();
    },
  };
}

export const doc = (text: string, mentions: { id: string; label: string }[] = []) => ({
  type: "doc",
  content: [
    {
      type: "paragraph",
      content: [
        { type: "text", text },
        ...mentions.flatMap((m) => [
          { type: "text", text: " " },
          { type: "mention", attrs: m },
        ]),
      ],
    },
  ],
});

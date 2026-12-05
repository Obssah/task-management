/**
 * Phase 0b exit criterion: an audited event travels to a subscribed client.
 * Needs PostgreSQL (DATABASE_URL) and Redis (REDIS_URL).
 */
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import { PrismaClient } from "@prisma/client";
import { Redis } from "ioredis";
import { io as connect, type Socket } from "socket.io-client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { recordEvent } from "@/server/audit";
import { relayOnce } from "@/server/outbox-relay";
import { createRealtimeServer } from "@/server/realtime-server";
import { signRealtimeToken } from "@/server/realtime-token";

const SECRET = "test-secret";
const redisUrl = process.env.REDIS_URL ?? "redis://localhost:6379";
const prisma = new PrismaClient();
const redis = new Redis(redisUrl);
let rt: Awaited<ReturnType<typeof createRealtimeServer>>;
let url: string;

beforeAll(async () => {
  rt = await createRealtimeServer({ redisUrl, secret: SECRET, corsOrigin: "*" });
  await new Promise<void>((r) => rt.http.listen(0, r));
  url = `http://localhost:${(rt.http.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await rt.close();
  redis.disconnect();
  await prisma.$disconnect();
});

function client(token: string): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const s = connect(url, { auth: { token }, transports: ["websocket"], reconnection: false });
    s.on("connect", () => resolve(s));
    s.on("connect_error", (e) => reject(e));
  });
}

describe("audited event → outbox → realtime client", () => {
  it("refuses a connection without a valid token", async () => {
    await expect(client("not-a-token")).rejects.toThrow("unauthorized");
    await expect(client(signRealtimeToken("u", "wrong-secret"))).rejects.toThrow("unauthorized");
  });

  it("while the secret changes, accepts tokens signed with the new or the previous secret", async () => {
    const rotating = await createRealtimeServer({
      redisUrl,
      secret: "new-secret",
      previousSecret: SECRET,
      corsOrigin: "*",
    });
    await new Promise<void>((r) => rotating.http.listen(0, r));
    const at = `http://localhost:${(rotating.http.address() as AddressInfo).port}`;
    const open = (token: string) =>
      new Promise<Socket>((resolve, reject) => {
        const s = connect(at, { auth: { token }, transports: ["websocket"], reconnection: false });
        s.on("connect", () => resolve(s));
        s.on("connect_error", (e) => reject(e));
      });
    try {
      // Web still on the old secret, web already on the new one, and a stranger.
      const fromOld = await open(signRealtimeToken("u-old", SECRET));
      const fromNew = await open(signRealtimeToken("u-new", "new-secret"));
      expect(fromOld.connected && fromNew.connected).toBe(true);
      fromOld.disconnect();
      fromNew.disconnect();
      await expect(open(signRealtimeToken("u", "wrong-secret"))).rejects.toThrow("unauthorized");
    } finally {
      await rotating.close();
    }
  });

  it("delivers to recipients who can see the task; the send-time re-check drops the rest", async () => {
    const org = await prisma.organization.create({
      data: { name: `ev-${randomUUID()}`, require2faRestricted: false },
    });
    const mkUser = async (role: "MEMBER" | "SUPER_ADMIN") =>
      (
        await prisma.user.create({
          data: { orgId: org.id, email: `${randomUUID()}@ev.test`, name: "U", orgRole: role },
        })
      ).id;
    const recipient = await mkUser("MEMBER");
    // A Super Admin who is not a member of the restricted workspace: notified by mistake,
    // but must receive nothing (§2.2 / §8.1).
    const bystander = await mkUser("SUPER_ADMIN");
    const ws = await prisma.workspace.create({
      data: { orgId: org.id, name: "R", visibility: "RESTRICTED" },
    });
    await prisma.workspaceMembership.create({
      data: { orgId: org.id, workspaceId: ws.id, userId: recipient, role: "MEMBER" },
    });
    const st = await prisma.status.create({
      data: {
        orgId: org.id,
        workspaceId: ws.id,
        name: "To do",
        category: "NOT_STARTED",
        position: 0,
      },
    });
    const project = await prisma.project.create({
      data: { orgId: org.id, workspaceId: ws.id, name: "P", key: "P" },
    });
    const task = await prisma.task.create({
      data: {
        orgId: org.id,
        projectId: project.id,
        number: 1,
        title: "secret",
        statusId: st.id,
        reporterId: recipient,
      },
    });
    const a = await client(signRealtimeToken(recipient, SECRET));
    const b = await client(signRealtimeToken(bystander, SECRET));
    const bystanderGot: unknown[] = [];
    b.on("event", (e) => bystanderGot.push(e));

    const received = new Promise<{ id: string; action: string }>((resolve) =>
      a.on("event", resolve),
    );

    const audit = await prisma.$transaction((tx) =>
      recordEvent(tx, {
        orgId: org.id,
        workspaceId: ws.id,
        actorId: recipient,
        action: "task.status_changed",
        entityType: "task",
        entityId: task.id,
        changes: { from: "To do", to: "In progress" },
        source: "WEB",
        notify: [recipient, bystander],
      }),
    );

    // Drain the outbox until our row is sent (other rows may exist from earlier runs).
    for (let i = 0; i < 20 && (await relayOnce(prisma, redis)) > 0; i++);

    const event = await received;
    expect(event).toMatchObject({ id: audit.id, action: "task.status_changed" });
    await new Promise((r) => setTimeout(r, 100));
    expect(bystanderGot).toHaveLength(0);

    const stored = await prisma.auditLog.findUnique({ where: { id: audit.id } });
    expect(stored?.action).toBe("task.status_changed");
    a.close();
    b.close();
  });

  it("audit log refuses updates", async () => {
    const row = await prisma.auditLog.create({
      data: {
        orgId: randomUUID(),
        action: "x",
        entityType: "t",
        entityId: randomUUID(),
        source: "SYSTEM",
      },
    });
    await expect(
      prisma.auditLog.update({ where: { id: row.id }, data: { action: "y" } }),
    ).rejects.toThrow(/append-only/);
  });

  it("allows only one running timer per user", async () => {
    const org = await prisma.organization.create({ data: { name: `t-${randomUUID()}` } });
    const user = await prisma.user.create({
      data: { orgId: org.id, email: `${randomUUID()}@x.test`, name: "T" },
    });
    const ws = await prisma.workspace.create({ data: { orgId: org.id, name: "W" } });
    const status = await prisma.status.create({
      data: {
        orgId: org.id,
        workspaceId: ws.id,
        name: "In progress",
        category: "ACTIVE",
        position: 0,
      },
    });
    const project = await prisma.project.create({
      data: { orgId: org.id, workspaceId: ws.id, name: "P", key: "P" },
    });
    let n = 0;
    const mk = () =>
      prisma.task.create({
        data: {
          orgId: org.id,
          projectId: project.id,
          number: ++n,
          title: "T",
          statusId: status.id,
          reporterId: user.id,
        },
      });
    const [t1, t2] = [await mk(), await mk()];
    const entry = (taskId: string) => ({
      orgId: org.id,
      userId: user.id,
      taskId,
      startedAt: new Date(),
      source: "TIMER" as const,
      timezone: "UTC",
    });

    await prisma.timeEntry.create({ data: entry(t1.id) });
    // Two tabs racing: the second open segment for the same user must fail at the database.
    // (the overlap exclusion constraint or the one-open-segment unique index, whichever fires first)
    await expect(prisma.timeEntry.create({ data: entry(t2.id) })).rejects.toThrow(
      /Unique constraint|time_entries_no_overlap/,
    );
    // A paused/stopped segment (with an end) does not block a new running one.
    await prisma.timeEntry.updateMany({
      where: { userId: user.id },
      data: { endedAt: new Date() },
    });
    await expect(prisma.timeEntry.create({ data: entry(t2.id) })).resolves.toBeTruthy();
  });
});

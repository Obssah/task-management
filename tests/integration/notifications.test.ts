/**
 * Phase 4: notification delivery rules (SPEC.md §8.1, §8.2) on the server side of the
 * "two tabs and a closed app" exit criterion. The browser side (which tab shows the toast)
 * is in tests/e2e/notifications.spec.ts.
 */
import type { AddressInfo } from "node:net";
import { io as connect, type Socket } from "socket.io-client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as comments from "@/server/comments";
import { emailUnreadUrgent } from "@/server/notifications/deliver";
import { notify } from "@/server/notifications/enqueue";
import { setTabFocus } from "@/server/notifications/focus";
import { listInbox, markRead, snoozeUntil, unreadCount } from "@/server/notifications/inbox";
import { saveMySettings } from "@/server/notifications/settings";
import { relayOnce } from "@/server/outbox-relay";
import { createRealtimeServer } from "@/server/realtime-server";
import { signRealtimeToken } from "@/server/realtime-token";
import { doc, prisma, setup, type Harness } from "./collab-fixtures";

let h: Harness;
const SECRET = "rt-secret";

beforeAll(async () => {
  h = await setup(
    { mgr: {}, dev: {}, other: {}, outsider: {} },
    {
      open: { visibility: "PUBLIC", members: { mgr: "MANAGER", dev: "MEMBER", other: "MEMBER" } },
      secret: { visibility: "RESTRICTED", members: { mgr: "MANAGER", dev: "MEMBER" } },
    },
  );
});
afterAll(async () => {
  await h.close();
  await prisma.$disconnect();
});

async function send(
  kind: "mention" | "comment" | "status" | "follow_up_due",
  userKey: string,
  taskId: string,
  wsKey = "open",
  title = "Hello",
) {
  await prisma.$transaction((tx) =>
    notify(tx, {
      orgId: h.orgId,
      kind,
      recipients: [h.users[userKey]!],
      workspaceId: h.ws[wsKey]!.id,
      taskId,
      title,
      body: "body text",
      url: `/tasks/${taskId}`,
    }),
  );
}
const subscribe = (userKey: string) =>
  prisma.pushSubscription.create({
    data: {
      orgId: h.orgId,
      userId: h.users[userKey]!,
      endpoint: `https://push.test/${userKey}/${Math.random()}`,
      p256dh: "k",
      auth: "a",
    },
  });

describe("§8.1 delivery", () => {
  it("collapses several events on one task within 2 minutes into one notification", async () => {
    const t = await h.task("mgr", "open");
    const t0 = new Date();
    await send("comment", "other", t, "open", "First");
    await h.drain(t0);
    await send("status", "other", t, "open", "Second");
    await h.drain(new Date(t0.getTime() + 60_000));
    let rows = await prisma.notification.findMany({ where: { userId: h.users.other!, taskId: t } });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.count).toBe(2);
    expect(rows[0]!.title).toMatch(/^2 updates on /);
    // After the window, a new notification.
    await send("comment", "other", t, "open", "Third");
    await h.drain(new Date(t0.getTime() + 5 * 60_000));
    rows = await prisma.notification.findMany({ where: { userId: h.users.other!, taskId: t } });
    expect(rows).toHaveLength(2);
  });

  it("urgent items never collapse", async () => {
    const t = await h.task("mgr", "open");
    await send("follow_up_due", "other", t);
    await send("follow_up_due", "other", t);
    await h.drain();
    expect(await prisma.notification.count({ where: { userId: h.users.other!, taskId: t } })).toBe(
      2,
    );
  });

  it("re-checks permission at send time: removed before delivery = nothing", async () => {
    const t = await h.task("mgr", "secret");
    await send("mention", "dev", t, "secret");
    await prisma.workspaceMembership.deleteMany({
      where: { workspaceId: h.ws.secret!.id, userId: h.users.dev! },
    });
    await h.drain();
    expect(await prisma.notification.count({ where: { userId: h.users.dev!, taskId: t } })).toBe(0);
    await prisma.workspaceMembership.create({
      data: { orgId: h.orgId, workspaceId: h.ws.secret!.id, userId: h.users.dev!, role: "MEMBER" },
    });
  });

  it("a mention of a non-member stays plain text and notifies no one (§14)", async () => {
    const t = await h.task("mgr", "open");
    const r = await comments.createComment(await h.me("mgr"), t, {
      body: doc("ping", [{ id: h.users.outsider!, label: "Outsider" }]),
    });
    expect(r.ok).toBe(true);
    await h.drain();
    expect(await prisma.notification.count({ where: { userId: h.users.outsider! } })).toBe(0);
    const c = await prisma.comment.findFirstOrThrow({ where: { taskId: t } });
    expect(c.mentionIds).toEqual([]);
    expect(c.bodyText).toContain("@Outsider");
  });

  it("mark read, mark all, snooze; read state syncs to other devices", async () => {
    const t = await h.task("mgr", "open");
    await send("mention", "dev", t);
    await h.drain();
    const dev = await h.me("dev");
    const before = await unreadCount(dev);
    const [first] = await listInbox(dev, { filter: "unread" });
    await markRead(dev, [first!.id]);
    expect(await unreadCount(dev)).toBe(before - 1);
    const sync = await prisma.outbox.findFirst({
      where: {
        orgId: h.orgId,
        topic: "realtime",
        payload: { path: ["action"], equals: "notification.read" },
      },
      orderBy: { createdAt: "desc" },
    });
    expect(sync?.payload).toMatchObject({ recipients: [h.users.dev], read: { ids: [first!.id] } });
    const until = snoozeUntil("tomorrow", "UTC", new Date("2026-12-03T15:00:00Z"));
    expect(until.toISOString()).toBe("2026-12-04T09:00:00.000Z");
    expect(snoozeUntil("next_week", "UTC", new Date("2026-12-03T15:00:00Z")).toISOString()).toBe(
      "2026-12-07T09:00:00.000Z",
    );
  });
});

describe("§8.2 push: closed app vs focused tab", () => {
  it("app closed (no focused tab): push is sent; restricted content never leaves", async () => {
    await subscribe("dev");
    const t = await h.task("mgr", "secret");
    h.pushes.length = 0;
    await send("mention", "dev", t, "secret", `Board pack ${SECRET}`);
    await h.drain();
    expect(h.pushes).toHaveLength(1);
    expect(h.pushes[0]!.msg).toMatchObject({ title: "You have an update", body: "" });
    expect(JSON.stringify(h.pushes)).not.toContain(SECRET);
  });

  it("a focused tab suppresses push; the tab shows it instead", async () => {
    const t = await h.task("mgr", "open");
    await setTabFocus(h.redis, h.users.dev!, "tab-1", true);
    h.pushes.length = 0;
    h.live.length = 0;
    await send("mention", "dev", t);
    await h.drain();
    expect(h.pushes).toHaveLength(0);
    expect(h.live.filter((l) => l.userId === h.users.dev)).toHaveLength(1);
    const log = await prisma.notificationDelivery.findFirst({
      where: { channel: "push", notification: { userId: h.users.dev!, taskId: t } },
    });
    expect(log).toMatchObject({ status: "skipped", detail: "tab_focused" });
    // The tab loses focus: the next one is pushed.
    await setTabFocus(h.redis, h.users.dev!, "tab-1", false);
    await send("mention", "dev", await h.task("mgr", "open"));
    await h.drain();
    expect(h.pushes).toHaveLength(1);
  });

  it("quiet hours suppress push; low priority never pushes", async () => {
    const dev = await h.me("dev");
    await saveMySettings(dev, { quietStart: "00:00", quietEnd: "23:59" });
    h.pushes.length = 0;
    await send("mention", "dev", await h.task("mgr", "open"));
    await send("status", "dev", await h.task("mgr", "open"));
    await h.drain();
    expect(h.pushes).toHaveLength(0);
    await saveMySettings(dev, { quietStart: null, quietEnd: null });
  });

  it("expired subscriptions are removed (§8.2)", async () => {
    const s = await subscribe("other");
    h.pushOutcome.next = "gone";
    await send("mention", "other", await h.task("mgr", "open"));
    await h.drain();
    h.pushOutcome.next = "ok";
    expect(await prisma.pushSubscription.findUnique({ where: { id: s.id } })).toBeNull();
  });

  it("unread urgent items fall back to email after 15 minutes, once", async () => {
    const t = await h.task("mgr", "open");
    const t0 = new Date();
    await send("follow_up_due", "other", t);
    await h.drain(t0);
    // The sweep covers every org and takes 200 rows at a time, and unread urgent rows from
    // earlier runs of the suite stay in the test database. Clear that backlog first (it is all
    // older than this test's notification), then look only at this notification and mail.
    const mine = { userId: h.users.other!, taskId: t, kind: "follow_up_due" };
    const to = (await prisma.user.findUniqueOrThrow({ where: { id: h.users.other! } })).email;
    const mailed = () => h.mail.filter((m) => m.to === to).length;
    const emailedAt = async () =>
      (await prisma.notification.findFirstOrThrow({ where: mine })).emailedAt;
    const at = (min: number) => () => new Date(t0.getTime() + min * 60_000);

    while ((await emailUnreadUrgent({ ...h.deps, now: at(10) })) > 0);
    expect(await emailedAt()).toBeNull();
    const before = mailed();
    await emailUnreadUrgent({ ...h.deps, now: at(16) });
    expect(await emailedAt()).toEqual(at(16)());
    const after = mailed();
    expect(after).toBeGreaterThan(before);
    await emailUnreadUrgent({ ...h.deps, now: at(30) });
    expect(await emailedAt()).toEqual(at(16)());
    expect(mailed()).toBe(after); // once only
  });

  it("mandatory triggers can’t be switched off; optional ones can", async () => {
    const other = await h.me("other");
    await saveMySettings(other, {
      channels: { follow_up_due: { push: false }, mention: { push: false } },
    });
    await subscribe("other");
    h.pushes.length = 0;
    await send("follow_up_due", "other", await h.task("mgr", "open"));
    await send("mention", "other", await h.task("mgr", "open"));
    await h.drain();
    expect(h.pushes).toHaveLength(1); // the follow-up only
  });
});

describe("§8.2 live delivery to two tabs", () => {
  it("both tabs of the recipient get the message; nobody else does", async () => {
    const rt = await createRealtimeServer({
      redisUrl: process.env.REDIS_URL ?? "redis://localhost:6379",
      secret: "s",
      corsOrigin: "*",
      prisma,
    });
    await new Promise<void>((r) => rt.http.listen(0, r));
    const url = `http://localhost:${(rt.http.address() as AddressInfo).port}`;
    const tab = (userKey: string) =>
      new Promise<Socket>((res, rej) => {
        const s = connect(url, {
          auth: { token: signRealtimeToken(h.users[userKey]!, "s") },
          transports: ["websocket"],
          reconnection: false,
        });
        s.on("connect", () => res(s));
        s.on("connect_error", rej);
      });
    const [a, b, c] = [await tab("dev"), await tab("dev"), await tab("other")];
    const got = { a: [] as unknown[], b: [] as unknown[], c: [] as unknown[] };
    a.on("notification", (n) => got.a.push(n));
    b.on("notification", (n) => got.b.push(n));
    c.on("notification", (n) => got.c.push(n));
    const readA: unknown[] = [];
    a.on("notifications-read", (r) => readA.push(r));
    // Tabs report focus; the gateway records it for the worker.
    a.emit("focus", true);
    await new Promise((r) => setTimeout(r, 100));
    expect(Object.keys(await h.redis.hgetall(`focus:${h.users.dev}`))).toHaveLength(1);

    await send("mention", "dev", await h.task("mgr", "open"), "open", "Two tabs");
    await h.drain();
    await new Promise((r) => setTimeout(r, 200));
    expect(got.a).toHaveLength(1);
    expect(got.b).toHaveLength(1);
    expect(got.c).toHaveLength(0);

    // Reading on one device tells the others (through the outbox relay).
    const dev = await h.me("dev");
    await markRead(dev, [(got.a[0] as { id: string }).id]);
    for (let i = 0; i < 20 && (await relayOnce(prisma, h.redis)) > 0; i++);
    await new Promise((r) => setTimeout(r, 200));
    expect(readA.length).toBeGreaterThan(0);

    a.close();
    await new Promise((r) => setTimeout(r, 100));
    expect(Object.keys(await h.redis.hgetall(`focus:${h.users.dev}`))).toHaveLength(0);
    b.close();
    c.close();
    await rt.close();
  });
});

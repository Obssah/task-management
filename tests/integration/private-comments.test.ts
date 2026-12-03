/**
 * Phase 4 exit criterion: private manager comments are invisible to the task's assignees on
 * every surface, whatever roles those assignees hold (SPEC.md §7.2). Assignees tested: a
 * plain member, a Workspace Manager, an Admin, and a reporting manager of another assignee.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as comments from "@/server/comments";
import { emailUnreadUrgent, sendDigests } from "@/server/notifications/deliver";
import { listInbox, unreadCount } from "@/server/notifications/inbox";
import { searchTasks } from "@/server/queries";
import { doc, prisma, setup, type Harness } from "./collab-fixtures";

const SECRET = `perfreview${randomUUID().slice(0, 6)}`;
const ASSIGNEES = ["dev", "mgrAssignee", "adminAssignee", "lead", "dev2"] as const;
let h: Harness;
let taskId: string;
let privateId: string;
let replyId: string;
let publicId: string;

beforeAll(async () => {
  h = await setup(
    {
      mgr: {},
      mgrAssignee: {},
      adminAssignee: { role: "ADMIN" },
      admin: { role: "ADMIN" },
      boss: {},
      dev: { reportsTo: "boss" },
      lead: {},
      dev2: { reportsTo: "lead" },
      peer: {},
    },
    {
      main: {
        visibility: "PRIVATE",
        members: {
          mgr: "MANAGER",
          mgrAssignee: "MANAGER",
          adminAssignee: "MEMBER",
          boss: "MEMBER",
          dev: "MEMBER",
          lead: "MEMBER",
          dev2: "MEMBER",
          peer: "MEMBER",
        },
      },
    },
  );
  taskId = await h.task("mgr", "main", { assigneeIds: ASSIGNEES.map((k) => h.users[k]!) });
  const pub = await comments.createComment(await h.me("mgr"), taskId, {
    body: doc("Kickoff notes"),
  });
  if (!pub.ok) throw new Error(pub.error);
  publicId = pub.id;
  const priv = await comments.createComment(await h.me("mgr"), taskId, {
    body: doc(`Concern about pace ${SECRET}`, [
      { id: h.users.dev!, label: "Dev" },
      { id: h.users.boss!, label: "Boss" },
    ]),
    manager: { visibility: "PRIVATE" },
  });
  if (!priv.ok) throw new Error(priv.error);
  privateId = priv.id;
  const reply = await comments.createComment(await h.me("boss"), taskId, {
    body: doc(`Agreed ${SECRET} reply`),
    parentId: privateId,
  });
  if (!reply.ok) throw new Error(reply.error);
  replyId = reply.id;
  await h.drain();
});

afterAll(async () => {
  await h.close();
  await prisma.$disconnect();
});

describe.each(ASSIGNEES)("as an assignee (%s), private comments are invisible", (who) => {
  it("thread, count and edit history", async () => {
    const u = await h.me(who);
    const list = await comments.listComments(u, taskId);
    expect(JSON.stringify(list)).not.toContain(SECRET);
    expect(list!.threads.map((t) => t.root.id)).toEqual([publicId]);
    expect(list!.canWritePrivate).toBe(false);
    expect(await comments.commentCount(u, taskId)).toBe(1);
    expect(await comments.commentHistory(u, privateId)).toBeNull();
  });

  it("search", async () => {
    expect(await searchTasks(await h.me(who), SECRET)).toEqual([]);
  });

  it("direct ids: every action answers like a missing comment", async () => {
    const u = await h.me(who);
    const missing = randomUUID();
    for (const id of [privateId, replyId]) {
      expect(await comments.editComment(u, id, doc("x"))).toEqual(
        await comments.editComment(u, missing, doc("x")),
      );
      expect(await comments.deleteComment(u, id)).toEqual(await comments.deleteComment(u, missing));
      expect(await comments.toggleReaction(u, id, "👍")).toEqual(
        await comments.toggleReaction(u, missing, "👍"),
      );
      expect(await comments.setResolved(u, id, true)).toEqual(
        await comments.setResolved(u, missing, true),
      );
      expect(await comments.createComment(u, taskId, { body: doc("x"), parentId: id })).toEqual(
        await comments.createComment(u, taskId, { body: doc("x"), parentId: missing }),
      );
    }
  });

  it("notifications, live messages, push and email: nothing about it", async () => {
    const id = h.users[who]!;
    const rows = await prisma.notification.findMany({ where: { userId: id } });
    // Not vacuous: they were told about the task and the public comment.
    expect(rows.some((r) => r.commentId === publicId || r.taskId === taskId)).toBe(true);
    expect(h.live.some((l) => l.userId === id)).toBe(true);
    expect(rows.filter((r) => r.commentId === privateId || r.commentId === replyId)).toEqual([]);
    expect(JSON.stringify(rows)).not.toContain(SECRET);
    expect(JSON.stringify(h.live.filter((l) => l.userId === id))).not.toContain(SECRET);
    expect(JSON.stringify(h.pushes)).not.toContain(SECRET); // nobody's device gets the text
    expect(h.mail.filter((m) => JSON.stringify(m).includes(SECRET))).toEqual([]);
  });

  it("the inbox, unread count, urgent email fallback and digest re-check old rows", async () => {
    const id = h.users[who]!;
    // A row that reached them before they became an assignee (or any stale row).
    await prisma.notification.create({
      data: {
        orgId: h.orgId,
        userId: id,
        kind: "comment",
        priority: "URGENT",
        taskId,
        commentId: privateId,
        title: `Comment ${SECRET}`,
        body: SECRET,
        url: `/tasks/${taskId}`,
        createdAt: new Date(Date.now() - 30 * 60_000),
      },
    });
    const u = await h.me(who);
    const inbox = await listInbox(u);
    expect(inbox.length).toBeGreaterThan(0);
    expect(JSON.stringify(inbox)).not.toContain(SECRET);
    const before = h.mail.length;
    await emailUnreadUrgent(h.deps);
    await prisma.notificationSettings.upsert({
      where: { userId: id },
      create: { userId: id, orgId: h.orgId, digest: "DAILY", workStartMin: 0 },
      update: { digest: "DAILY", workStartMin: 0, lastDigestAt: null },
    });
    await sendDigests(h.deps);
    expect(JSON.stringify(h.mail.slice(before))).not.toContain(SECRET);
    expect(await unreadCount(u)).toBe((await listInbox(u, { filter: "unread" })).length);
  });

  it("can’t write one", async () => {
    const r = await comments.createComment(await h.me(who), taskId, {
      body: doc("x"),
      manager: { visibility: "PRIVATE" },
    });
    expect(r.ok).toBe(false);
  });
});

describe("§7.2 controls and edges", () => {
  it.each(["mgr", "boss", "admin"])(
    "%s (manager, assignee’s reporting manager, Admin with access) sees it",
    async (who) => {
      const list = await comments.listComments(await h.me(who), taskId);
      expect(JSON.stringify(list)).toContain(SECRET);
      expect((await searchTasks(await h.me(who), SECRET)).map((t) => t.id)).toContain(taskId);
    },
  );

  it("an ordinary member who isn’t an assignee doesn’t see it either", async () => {
    expect(JSON.stringify(await comments.listComments(await h.me("peer"), taskId))).not.toContain(
      SECRET,
    );
  });

  it("a mention of an assignee in a private comment is plain text and notifies no one", async () => {
    const c = await prisma.comment.findUniqueOrThrow({ where: { id: privateId } });
    expect(c.mentionIds).toEqual([h.users.boss]);
    expect(JSON.stringify(c.body)).toContain('"text":"@Dev"');
    const bossRows = await prisma.notification.findMany({
      where: { userId: h.users.boss!, kind: "mention" },
    });
    expect(bossRows.length).toBe(1);
  });

  it("a reply in a private thread is private", async () => {
    expect((await prisma.comment.findUniqueOrThrow({ where: { id: replyId } })).visibility).toBe(
      "PRIVATE",
    );
  });

  it("the audit log never holds comment text", async () => {
    const rows = await prisma.auditLog.findMany({
      where: { orgId: h.orgId, entityType: "comment" },
    });
    expect(rows.length).toBeGreaterThan(0);
    expect(JSON.stringify(rows)).not.toContain(SECRET);
  });

  it("becoming an assignee hides it at once, including inbox items received before", async () => {
    const boss = await h.me("boss");
    expect(JSON.stringify(await listInbox(boss))).toContain(SECRET);
    const t = await prisma.task.findUniqueOrThrow({ where: { id: taskId } });
    const r = await (
      await import("@/server/tasks/service")
    ).setAssignees(
      await h.me("mgr"),
      taskId,
      t.version,
      [...ASSIGNEES.map((k) => h.users[k]!), h.users.boss!],
      h.users.dev!,
    );
    expect(r.ok).toBe(true);
    const after = await h.me("boss");
    expect(JSON.stringify(await comments.listComments(after, taskId))).not.toContain(SECRET);
    expect(JSON.stringify(await listInbox(after))).not.toContain(SECRET);
    expect(await searchTasks(after, SECRET)).toEqual([]);
  });

  it.todo("exports and AI output exclude it (phases 7 and 9)");
});

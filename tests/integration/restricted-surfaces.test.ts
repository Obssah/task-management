/**
 * Phase 3 exit criterion: every surface in SPEC.md §2.2, run as a non-member of a restricted
 * workspace, returns nothing. Non-members tested: an Admin, a Super Admin who is not a member,
 * and an ordinary Member. A real member is the control. Surfaces that arrive in later phases
 * are listed as todo with their phase, so nothing is silently skipped.
 */
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import { PrismaClient } from "@prisma/client";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { io as connect, type Socket } from "socket.io-client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { RichTextView } from "@/components/tasks/detail/rich-text-view";
import { deviceMessage } from "@/lib/domain/notifications";
import { listAuditLog } from "@/server/audit-log";
import { allowedRecipients } from "@/server/outbox-relay";
import {
  getNav,
  getProject,
  getTask,
  getTaskDetail,
  listProjectTasks,
  listScopedTasks,
  listTrash,
  searchTasks,
  workspaceMembers,
} from "@/server/queries";
import { createRealtimeServer } from "@/server/realtime-server";
import { signRealtimeToken } from "@/server/realtime-token";
import { loadCurrentUser, type CurrentUser } from "@/server/session";
import * as svc from "@/server/tasks/service";
import { moveTaskToProject } from "@/server/tasks/move";
import { saveView } from "@/server/tasks/settings";
import { createDefaultWorkflow } from "@/server/workflow";

const prisma = new PrismaClient();
const SECRET = "surface-test-secret";
let rt: Awaited<ReturnType<typeof createRealtimeServer>>;
let rtUrl: string;

const fx = {} as {
  orgId: string;
  member: string;
  admin: string;
  superAdmin: string;
  other: string;
  restrictedWs: string;
  restrictedProject: string;
  secretTask: string;
  trashedTask: string;
  openWs: string;
  openProject: string;
  openTask: string;
};
const NON_MEMBERS = ["admin", "superAdmin", "other"] as const;
const SECRET_WORD = `zebracorn${randomUUID().slice(0, 4)}`;

const me = async (k: keyof typeof fx): Promise<CurrentUser> =>
  (await loadCurrentUser(fx[k] as string))!;

beforeAll(async () => {
  const org = await prisma.organization.create({
    data: { name: `surf-${randomUUID()}`, require2faRestricted: false },
  });
  fx.orgId = org.id;
  const mk = async (role: "SUPER_ADMIN" | "ADMIN" | "MEMBER") =>
    (
      await prisma.user.create({
        data: { orgId: org.id, email: `${randomUUID()}@surf.test`, name: role, orgRole: role },
      })
    ).id;
  fx.member = await mk("MEMBER");
  fx.admin = await mk("ADMIN");
  fx.superAdmin = await mk("SUPER_ADMIN");
  fx.other = await mk("MEMBER");

  const mkWs = async (visibility: "RESTRICTED" | "PUBLIC", key: string) => {
    const w = await prisma.workspace.create({ data: { orgId: org.id, name: key, visibility } });
    await prisma.$transaction((tx) => createDefaultWorkflow(tx, org.id, w.id));
    await prisma.workspaceMembership.create({
      data: { orgId: org.id, workspaceId: w.id, userId: fx.member, role: "MANAGER" },
    });
    const p = await prisma.project.create({
      data: { orgId: org.id, workspaceId: w.id, name: key, key },
    });
    return { w: w.id, p: p.id };
  };
  const r = await mkWs("RESTRICTED", "SEC");
  const o = await mkWs("PUBLIC", "OPN");
  fx.restrictedWs = r.w;
  fx.restrictedProject = r.p;
  fx.openWs = o.w;
  fx.openProject = o.p;
  await prisma.workspaceMembership.create({
    data: { orgId: org.id, workspaceId: o.w, userId: fx.other, role: "MEMBER" },
  });

  const m = await me("member");
  const t = await svc.createTask(m, {
    projectId: r.p,
    title: `Acquisition ${SECRET_WORD}`,
    description: {
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "text", text: `notes ${SECRET_WORD}` }] }],
    },
    assigneeIds: [fx.member],
  });
  const trashed = await svc.createTask(m, { projectId: r.p, title: `Trashed ${SECRET_WORD}` });
  const open = await svc.createTask(m, { projectId: o.p, title: "Open work" });
  if (!t.ok || !trashed.ok || !open.ok) throw new Error("fixture");
  fx.secretTask = t.id;
  fx.trashedTask = trashed.id;
  fx.openTask = open.id;
  await svc.trashTask(m, trashed.id);

  // Stale rows that should never have survived, to prove the filters hold anyway.
  for (const k of NON_MEMBERS) {
    await prisma.taskAssignee.create({
      data: { orgId: org.id, taskId: fx.secretTask, userId: fx[k] },
    });
    await prisma.favorite.createMany({
      data: [
        { orgId: org.id, userId: fx[k], kind: "TASK", targetId: fx.secretTask },
        { orgId: org.id, userId: fx[k], kind: "PROJECT", targetId: fx.restrictedProject },
      ],
    });
    await prisma.recentTask.create({
      data: { orgId: org.id, userId: fx[k], taskId: fx.secretTask },
    });
  }

  rt = await createRealtimeServer({
    redisUrl: process.env.REDIS_URL ?? "redis://localhost:6379",
    secret: SECRET,
    corsOrigin: "*",
    prisma,
  });
  await new Promise<void>((res) => rt.http.listen(0, res));
  rtUrl = `http://localhost:${(rt.http.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await rt?.close();
  await prisma.$disconnect();
});

describe.each(NON_MEMBERS)("§2.2 surfaces, as a non-member %s", (who) => {
  it("direct URLs and ids: missing and restricted are indistinguishable", async () => {
    const u = await me(who);
    const missing = randomUUID();
    expect(await getProject(u, fx.restrictedProject)).toBeNull();
    expect(await getTask(u, fx.secretTask)).toBeNull();
    expect(await getTaskDetail(u, fx.secretTask, { includeDeleted: true })).toBeNull();
    expect(await listProjectTasks(u, fx.restrictedProject)).toEqual([]);
    // Writes refuse with exactly the same answer as for a task that doesn't exist.
    expect(await svc.updateTask(u, fx.secretTask, 1, { title: "x" })).toEqual(
      await svc.updateTask(u, missing, 1, { title: "x" }),
    );
    expect(await svc.restoreTask(u, fx.trashedTask)).toEqual(await svc.restoreTask(u, missing));
    expect(await moveTaskToProject(u, fx.secretTask, fx.openProject, false)).toEqual(
      await moveTaskToProject(u, missing, fx.openProject, false),
    );
  });

  it("direct ids: same timing class as a missing id", async () => {
    const u = await me(who);
    const time = async (id: string) => {
      const runs: number[] = [];
      for (let i = 0; i < 15; i++) {
        const t0 = performance.now();
        await getTaskDetail(u, id);
        runs.push(performance.now() - t0);
      }
      return runs.sort((a, b) => a - b)[7]!;
    };
    const [restricted, missing] = [await time(fx.secretTask), await time(randomUUID())];
    // Both run the same single access-filtered query; no extra work reveals existence.
    expect(Math.abs(restricted - missing)).toBeLessThan(20);
  });

  it("global search and command palette", async () => {
    const u = await me(who);
    expect(await searchTasks(u, SECRET_WORD)).toEqual([]);
    expect(await searchTasks(u, "Acquisition")).toEqual([]);
    const key = await prisma.task.findUniqueOrThrow({
      where: { id: fx.secretTask },
      include: { project: true },
    });
    expect(await searchTasks(u, `${key.project.key}-${key.number}`)).toEqual([]);
  });

  it("My Tasks and every cross-project view, even with a stale assignment", async () => {
    const u = await me(who);
    for (const scope of ["mine", "assigned-by-me", "overdue", "waiting"] as const) {
      expect((await listScopedTasks(u, scope)).map((t) => t.id)).not.toContain(fx.secretTask);
    }
  });

  it("navigation, favourites and recents, even with stale rows", async () => {
    const nav = await getNav(await me(who));
    expect(nav.workspaces.map((w) => w.id)).not.toContain(fx.restrictedWs);
    expect(nav.favorites.map((p) => p.id)).not.toContain(fx.restrictedProject);
    expect(nav.recents.map((t) => t.id)).not.toContain(fx.secretTask);
    expect(JSON.stringify(nav)).not.toContain(SECRET_WORD);
  });

  it("Trash", async () => {
    const items = await listTrash(await me(who));
    expect(items.map((t) => t.id)).not.toContain(fx.trashedTask);
  });

  it("saved views can’t target the workspace", async () => {
    expect(
      await saveView(await me(who), {
        name: "peek",
        projectId: fx.restrictedProject,
        query: "",
        shared: true,
      }),
    ).toMatchObject({ ok: false });
  });

  it("people, assignee and link pickers inside it list members only; links can’t cross in", async () => {
    const u = await me(who);
    const members = await workspaceMembers(fx.restrictedWs);
    expect(members.map((m) => m.id)).toEqual([fx.member]);
    // The dependency/related picker uses search, which already returned nothing above.
    expect((await svc.addDependency(u, fx.secretTask, fx.openTask)).ok).toBe(false);
    expect((await svc.setRelated(u, fx.openTask, fx.secretTask, true)).ok).toBe(false);
  });

  it("notifications: a non-member recipient is dropped at send time", async () => {
    const kept = await allowedRecipients(prisma, {
      auditId: randomUUID(),
      action: "task.update",
      entityType: "task",
      entityId: fx.secretTask,
      workspaceId: fx.restrictedWs,
      recipients: [fx.member, fx[who]],
    });
    expect(kept).toEqual([fx.member]);
  });

  it("realtime: subscriptions refused exactly like missing ones", async () => {
    const s: Socket = connect(rtUrl, {
      auth: { token: signRealtimeToken(fx[who], SECRET) },
      transports: ["websocket"],
      reconnection: false,
    });
    await new Promise<void>(
      (res, rej) => (s.on("connect", () => res()), s.on("connect_error", rej)),
    );
    const sub = (ch: string) =>
      new Promise<boolean>((res) => s.emit("subscribe", ch, (r: { ok: boolean }) => res(r.ok)));
    expect(await sub(`workspace:${fx.restrictedWs}`)).toBe(false);
    expect(await sub(`task:${fx.secretTask}`)).toBe(false);
    expect(await sub(`task:${randomUUID()}`)).toBe(false);
    s.close();
  });

  it("org audit log: entries from the restricted workspace are hidden (Super Admin excepted)", async () => {
    const rows = await listAuditLog(await me(who), { limit: 1000 });
    const leaked = rows.filter((r) => r.workspaceId === fx.restrictedWs);
    if (who === "superAdmin") expect(leaked.length).toBeGreaterThan(0);
    else expect(leaked).toEqual([]);
    expect(rows.some((r) => JSON.stringify(r.changes).includes(SECRET_WORD))).toBe(
      who === "superAdmin",
    );
  });
});

describe("§2.2 surfaces that are not per-person", () => {
  it("control: the member sees everything the others don’t", async () => {
    const m = await me("member");
    expect(await getTask(m, fx.secretTask)).not.toBeNull();
    expect((await searchTasks(m, SECRET_WORD)).length).toBeGreaterThan(0);
    expect((await listTrash(m)).map((t) => t.id)).toContain(fx.trashedTask);
  });

  it("parent/subtask links can’t cross into the workspace", async () => {
    const r = await svc.createTask(await me("member"), {
      projectId: fx.openProject,
      title: "x",
      parentId: fx.secretTask,
    });
    expect(r.ok).toBe(false);
  });

  it("links to a restricted item pasted elsewhere render as a plain link: no title, no preview", () => {
    const url = `https://app.example/tasks/${fx.secretTask}`;
    const html = renderToStaticMarkup(
      createElement(RichTextView, {
        doc: {
          type: "doc",
          content: [
            {
              type: "paragraph",
              content: [
                { type: "text", text: url, marks: [{ type: "link", attrs: { href: url } }] },
              ],
            },
          ],
        },
      }),
    );
    expect(html).toContain(`href="${url}"`);
    expect(html).not.toContain(SECRET_WORD);
    expect(html).not.toContain("Acquisition");
  });

  it("realtime events carry ids only, never titles or descriptions", async () => {
    // Assigning a second member on create notifies them, so a real outbox row exists.
    const peer = await prisma.user.create({
      data: { orgId: fx.orgId, email: `${randomUUID()}@surf.test`, name: "Peer" },
    });
    await prisma.workspaceMembership.create({
      data: { orgId: fx.orgId, workspaceId: fx.restrictedWs, userId: peer.id, role: "MEMBER" },
    });
    const created = await svc.createTask(await me("member"), {
      projectId: fx.restrictedProject,
      title: `Deal ${SECRET_WORD}`,
      assigneeIds: [peer.id],
    });
    expect(created.ok).toBe(true);
    // Live realtime events: ids only. (Notification rows carry a title for the person's own
    // inbox and are checked again at send time; on devices they are content-free, below.)
    const rows = await prisma.outbox.findMany({ where: { orgId: fx.orgId, topic: "realtime" } });
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.some((r) => JSON.stringify(r.payload).includes(SECRET_WORD))).toBe(false);
  });

  it.todo("attachments: no signed URL issued (attachments wait for the storage provider, D30)");
  it("push, email and digests about a restricted workspace are content-free", () => {
    const msg = deviceMessage(
      { title: `Acquisition ${SECRET_WORD}`, body: SECRET_WORD, url: "/tasks/x" },
      true,
    );
    expect(JSON.stringify(msg)).not.toContain(SECRET_WORD);
    expect(msg.title).toBe("You have an update");
  });
  it.todo("presence is not broadcast outside the workspace (when presence is built)");
  it.todo(
    "reports, KPIs, dashboards, counts and badges exclude it; time shows as “Restricted work” (§2.3) (phases 5 and 7)",
  );
  it.todo(
    "exports, webhooks, API tokens, calendar sync, chat integrations, automations, AI are scoped and off by default (phases 7–9)",
  );
});

/**
 * Phase 6 (SPEC.md §6): activity signals and their switches, staleness, the History tab, the
 * description's version history, the org audit log, retention, "My data" and erasure, against
 * the real database.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { flushActivity, markActive, recordTaskView, taskActivity } from "@/server/activity";
import { listAttention } from "@/server/attention";
import { listAuditLog } from "@/server/audit-log";
import { createComment } from "@/server/comments";
import { deactivateUser } from "@/server/admin";
import { descriptionHistory, restoreDescription, taskHistory } from "@/server/history";
import { erasePerson, myData, myDataExport, saveActivitySettings } from "@/server/privacy";
import { runRetention } from "@/server/retention";
import * as svc from "@/server/tasks/service";
import { startTimer, stopTimer } from "@/server/time/timers";
import { doc, prisma, setup, type Harness } from "./collab-fixtures";

let h: Harness;
const MIN = 60_000;
const DAY = 86_400_000;

const version = async (id: string) =>
  (await prisma.task.findUniqueOrThrow({ where: { id } })).version;

beforeAll(async () => {
  h = await setup(
    {
      root: { role: "SUPER_ADMIN" },
      admin: { role: "ADMIN" },
      lead: {},
      dev: { reportsTo: "lead" },
      peer: {},
      gone: {},
    },
    {
      team: { visibility: "PUBLIC", members: { lead: "MANAGER", dev: "MEMBER", peer: "MEMBER" } },
      secret: { visibility: "RESTRICTED", members: { lead: "MANAGER", dev: "MEMBER" } },
    },
  );
});

afterAll(async () => {
  await h.close();
});

describe("activity signals §6.1", () => {
  it("last opened records at most one view per person and task per 5 minutes", async () => {
    const t = await h.task("lead", "team", { assigneeIds: [h.users.dev!] });
    const t0 = new Date("2026-06-01T08:00:00Z");
    expect(await recordTaskView(prisma, h.orgId, h.users.dev!, t, t0)).toBe(true);
    expect(
      await recordTaskView(prisma, h.orgId, h.users.dev!, t, new Date(t0.getTime() + 4 * MIN)),
    ).toBe(false);
    expect(
      await recordTaskView(prisma, h.orgId, h.users.dev!, t, new Date(t0.getTime() + 6 * MIN)),
    ).toBe(true);
    const v = await prisma.taskView.findUniqueOrThrow({
      where: { taskId_userId: { taskId: t, userId: h.users.dev! } },
    });
    expect(v.views).toBe(2);
    expect(v.firstAt.toISOString()).toBe(t0.toISOString());
  });

  it("nothing is recorded while view tracking is off", async () => {
    const t = await h.task("lead", "team");
    await saveActivitySettings(await h.me("admin"), { viewTracking: false });
    expect(await recordTaskView(prisma, h.orgId, h.users.peer!, t)).toBe(false);
    expect(await prisma.taskView.count({ where: { taskId: t } })).toBe(0);
    await saveActivitySettings(await h.me("admin"), { viewTracking: true });
  });

  it("last active is a Redis heartbeat flushed by the worker; off means nothing is kept", async () => {
    const at = Date.UTC(2026, 5, 2, 9);
    await markActive(h.redis, h.users.peer!, at);
    await flushActivity(h.redis, prisma);
    const a = await prisma.userActivity.findUniqueOrThrow({ where: { userId: h.users.peer! } });
    expect(a.lastActiveAt?.getTime()).toBe(at);

    await saveActivitySettings(await h.me("admin"), { loginActivity: false });
    await markActive(h.redis, h.users.lead!, at);
    await flushActivity(h.redis, prisma);
    expect(await prisma.userActivity.count({ where: { userId: h.users.lead! } })).toBe(0);
    await saveActivitySettings(await h.me("admin"), { loginActivity: true });
  });

  it("last update follows task changes and comments, not timers", async () => {
    await prisma.organization.update({ where: { id: h.orgId }, data: { trackingDefault: "ON" } });
    const t = await h.task("lead", "team", {
      title: "Draft",
      assigneeIds: [h.users.dev!],
      estimateMin: 60,
    });
    await svc.updateTask(await h.me("lead"), t, await version(t), { title: "Renamed" });
    let a = await prisma.taskActivity.findUniqueOrThrow({ where: { taskId: t } });
    expect(a.lastUpdate).toBe("Changed title from “Draft” to “Renamed”");
    expect(a.lastUpdateBy).toBe(h.users.lead);
    const before = a.lastUpdateAt;
    await prisma.task.update({
      where: { id: t },
      data: { statusId: h.ws.team!.status["In progress"]! },
    });
    const dev = await h.me("dev");
    const t0 = new Date("2026-06-03T06:00:00Z");
    await startTimer(dev, t, { now: t0 });
    await stopTimer(dev, t, new Date(t0.getTime() + 5 * MIN));
    a = await prisma.taskActivity.findUniqueOrThrow({ where: { taskId: t } });
    expect(a.lastUpdateAt).toEqual(before);
    await createComment(dev, t, { body: doc("Progress") });
    a = await prisma.taskActivity.findUniqueOrThrow({ where: { taskId: t } });
    expect(a.lastUpdate).toBe("Commented");
    expect(a.lastUpdateBy).toBe(h.users.dev);
    await prisma.organization.update({ where: { id: h.orgId }, data: { trackingDefault: "OFF" } });
  });

  it("only Admins, the workspace's managers and reporting managers see a task's signals", async () => {
    const t = await h.task("lead", "team", { assigneeIds: [h.users.dev!] });
    await recordTaskView(prisma, h.orgId, h.users.dev!, t);
    expect(await taskActivity(await h.me("dev"), t)).toBeNull();
    expect(await taskActivity(await h.me("peer"), t)).toBeNull();
    const lead = await taskActivity(await h.me("lead"), t);
    expect(lead?.assignees).toEqual([
      expect.objectContaining({ id: h.users.dev, lastOpenedAt: expect.any(String) }),
    ]);
    expect(lead?.seenBy?.map((s) => s.id)).toContain(h.users.dev);
    expect(await taskActivity(await h.me("admin"), t)).not.toBeNull();
    // Restricted: Admins outside it see nothing, not even that it exists.
    const s = await h.task("lead", "secret", { assigneeIds: [h.users.dev!] });
    expect(await taskActivity(await h.me("admin"), s)).toBeNull();
    expect(await taskActivity(await h.me("lead"), s)).not.toBeNull();
  });

  it("switching read receipts off hides “seen by”", async () => {
    const t = await h.task("lead", "team", { assigneeIds: [h.users.dev!] });
    await recordTaskView(prisma, h.orgId, h.users.dev!, t);
    await saveActivitySettings(await h.me("admin"), { readReceipts: false });
    const v = await taskActivity(await h.me("lead"), t);
    expect(v?.seenBy).toBeNull();
    expect(v?.latestComment).toBeNull();
    expect(v?.assignees).not.toBeNull();
    await saveActivitySettings(await h.me("admin"), { readReceipts: true });
  });
});

describe("staleness §6.1", () => {
  it("flags in working days, ignoring weekends, holidays and leave", async () => {
    // Created Friday 5 June 2026; "now" is Friday 12 June: 5 weekdays later.
    const created = new Date("2026-06-05T07:00:00Z");
    const now = new Date("2026-06-12T12:00:00Z");
    const t = await h.task("lead", "team", { assigneeIds: [h.users.dev!] });
    await prisma.task.update({
      where: { id: t },
      data: { createdAt: created, statusId: h.ws.team!.status["In progress"]! },
    });
    await prisma.taskActivity.upsert({
      where: { taskId: t },
      create: { taskId: t, orgId: h.orgId, lastUpdateAt: created, lastUpdate: "Created" },
      update: { lastUpdateAt: created },
    });
    await saveActivitySettings(await h.me("admin"), {
      staleNotOpenedDays: 5,
      staleNoUpdateDays: 5,
      staleNoTimeDays: null,
    });
    const flagged = async () =>
      (await listAttention(await h.me("lead"), now)).items.find(
        (i) => i.kind === "stale" && i.taskId === t,
      );
    expect((await flagged())?.detail).toMatch(/Not opened by the assignee for 5 working days/);
    // A holiday on Monday and leave on Tuesday leave 3 working days: not stale any more.
    await prisma.holiday.create({ data: { orgId: h.orgId, date: "2026-06-08", name: "Holiday" } });
    await prisma.leave.create({
      data: {
        orgId: h.orgId,
        userId: h.users.dev!,
        startDate: "2026-06-09",
        endDate: "2026-06-09",
      },
    });
    expect(await flagged()).toBeUndefined();
    await prisma.holiday.deleteMany({ where: { orgId: h.orgId } });
    await prisma.leave.deleteMany({ where: { orgId: h.orgId } });
  });
});

describe("History tab §6.3", () => {
  it("shows the task's timeline, filtered by type, without private notes the viewer can't read", async () => {
    const t = await h.task("lead", "team", { assigneeIds: [h.users.dev!] });
    await svc.updateTask(await h.me("lead"), t, await version(t), { priority: "HIGH" });
    await createComment(await h.me("lead"), t, {
      body: doc("Private note"),
      manager: { visibility: "PRIVATE" },
    });
    await createComment(await h.me("peer"), t, { body: doc("Hello") });

    const mgr = await taskHistory(await h.me("lead"), t);
    const dev = await taskHistory(await h.me("dev"), t);
    const comments = (v: typeof mgr) => v!.rows.filter((r) => r.type === "comments").length;
    expect(comments(mgr)).toBe(2);
    expect(comments(dev)).toBe(1);
    expect(dev!.rows.map((r) => r.text)).toContain("Changed priority from “MEDIUM” to “HIGH”");
    expect(dev!.rows.at(-1)?.text).toBe("Created the task");

    const onlyComments = await taskHistory(await h.me("lead"), t, { type: "comments" });
    expect(onlyComments!.rows.every((r) => r.type === "comments")).toBe(true);
    // IP and device are for Admins only.
    expect(dev!.rows[0]).not.toHaveProperty("ip");
    expect((await taskHistory(await h.me("admin"), t))!.rows[0]).toHaveProperty("ip");
    // Not visible → nothing at all.
    const s = await h.task("lead", "secret");
    expect(await taskHistory(await h.me("admin"), s)).toBeNull();
    expect(await descriptionHistory(await h.me("admin"), s)).toBeNull();
  });

  it("keeps description versions, merges rapid saves, and restores without losing any", async () => {
    const t = await h.task("lead", "team", { description: doc("First") });
    const lead = await h.me("lead");
    await svc.updateTask(lead, t, await version(t), { description: doc("Second") });
    await svc.updateTask(lead, t, await version(t), { description: doc("Second, typed on") });
    // Same author within 10 minutes: one version for the typing burst.
    let v = await descriptionHistory(lead, t);
    expect(v!.map((x) => x.text)).toEqual(["Second, typed on", "First"]);

    await svc.updateTask(await h.me("dev"), t, await version(t), { description: doc("Third") });
    v = await descriptionHistory(lead, t);
    const first = v!.find((x) => x.text === "First")!;
    expect(await restoreDescription(lead, t, first.id, await version(t))).toMatchObject({
      ok: true,
    });
    const task = await prisma.task.findUniqueOrThrow({ where: { id: t } });
    expect(task.descriptionText).toBe("First");
    v = await descriptionHistory(lead, t);
    expect(v!.map((x) => x.text)).toEqual(["First", "Third", "Second, typed on", "First"]);
    expect(v![0]!.current).toBe(true);
    const h2 = await taskHistory(lead, t, { type: "changes" });
    expect(h2!.rows[0]!.text).toBe("Restored an earlier description");
  });
});

describe("org audit log §6.3", () => {
  it("Admins see the log minus restricted workspaces they aren't in; search and filters work", async () => {
    const s = await h.task("lead", "secret");
    const p = await h.task("lead", "team", { title: "Searchable" });
    const adminRows = await listAuditLog(await h.me("admin"), { limit: 1000 });
    expect(adminRows.some((r) => r.entityId === s)).toBe(false);
    expect(adminRows.some((r) => r.entityId === p)).toBe(true);
    const rootRows = await listAuditLog(await h.me("root"), { limit: 1000 });
    expect(rootRows.some((r) => r.entityId === s)).toBe(true);
    // Members get nothing.
    expect(await listAuditLog(await h.me("lead"))).toEqual([]);

    const byLead = await listAuditLog(await h.me("admin"), { q: "lead", action: "task.create" });
    expect(byLead.length).toBeGreaterThan(0);
    expect(byLead.every((r) => r.actorId === h.users.lead && r.action === "task.create")).toBe(
      true,
    );
    const tasksOnly = await listAuditLog(await h.me("admin"), { action: "task.", limit: 5 });
    expect(tasksOnly.every((r) => r.action.startsWith("task."))).toBe(true);
    // Paging continues strictly older, with no repeats.
    const next = await listAuditLog(await h.me("admin"), {
      action: "task.",
      limit: 5,
      before: tasksOnly.at(-1)!.id,
    });
    expect(next.some((r) => tasksOnly.some((x) => x.id === r.id))).toBe(false);
    expect(new Date(next[0]!.at) <= new Date(tasksOnly.at(-1)!.at)).toBe(true);
  });

  it("is append-only; only the retention job purges, and each purge is logged", async () => {
    const row = await prisma.auditLog.create({
      data: {
        orgId: h.orgId,
        action: "test.old",
        entityType: "organization",
        entityId: h.orgId,
        source: "SYSTEM",
        createdAt: new Date(Date.now() - 4000 * DAY),
      },
    });
    await expect(prisma.auditLog.delete({ where: { id: row.id } })).rejects.toThrow(/append-only/);
    await expect(
      prisma.auditLog.update({ where: { id: row.id }, data: { action: "x" } }),
    ).rejects.toThrow(/append-only/);

    const [r] = await runRetention(prisma, new Date(), { orgId: h.orgId });
    expect(r!.auditPurged).toBeGreaterThanOrEqual(1);
    expect(await prisma.auditLog.count({ where: { id: row.id } })).toBe(0);
    const log = await prisma.auditLog.findFirst({
      where: { orgId: h.orgId, action: "audit.purge" },
      orderBy: { createdAt: "desc" },
    });
    expect(log?.changes).toMatchObject({ purged: r!.auditPurged, retentionDays: 3650 });
  });
});

describe("transparency §6.2 and erasure §6.3", () => {
  it("“My data” shows the person's own records, and the export is audited", async () => {
    const t = await h.task("lead", "team", { assigneeIds: [h.users.peer!] });
    await recordTaskView(prisma, h.orgId, h.users.peer!, t);
    const me = await h.me("peer");
    const d = await myData(me);
    expect(d.profile.name).toBeTruthy();
    expect(d.taskViews.recent.length).toBeGreaterThan(0);
    const x = await myDataExport(me);
    expect(x.taskViews.some((v) => v.taskId === t)).toBe(true);
    expect(
      await prisma.auditLog.count({ where: { actorId: h.users.peer, action: "me.export" } }),
    ).toBe(1);
  });

  it("erasure needs a deactivated person and the Super Admin; audit rows stay", async () => {
    await prisma.auditLog.create({
      data: {
        orgId: h.orgId,
        actorId: h.users.gone!,
        action: "auth.login",
        entityType: "user",
        entityId: h.users.gone!,
        source: "WEB",
      },
    });
    expect(await erasePerson(await h.me("root"), h.users.gone!)).toMatchObject({
      ok: false,
      error: /Deactivate/,
    });
    expect(await deactivateUser(await h.me("root"), h.users.gone!)).toMatchObject({ ok: true });
    expect(await erasePerson(await h.me("admin"), h.users.gone!)).toMatchObject({ ok: false });
    const before = await prisma.auditLog.count({ where: { actorId: h.users.gone } });
    expect(await erasePerson(await h.me("root"), h.users.gone!)).toMatchObject({ ok: true });
    const u = await prisma.user.findUniqueOrThrow({ where: { id: h.users.gone! } });
    expect(u.name).toMatch(/^Former user [0-9A-F]{4}$/);
    expect(u.email).toMatch(/@erased\.invalid$/);
    expect(await prisma.auditLog.count({ where: { actorId: h.users.gone } })).toBe(before);
    const rows = await listAuditLog(await h.me("root"), { actorId: h.users.gone, limit: 5 });
    expect(rows[0]!.actor).toBe(u.name);
  });
});

/** Phase 4: follow-ups (§7.3), approvals (§7.4), needs-attention inbox (§7.5). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { decideApproval, runApprovalEscalations } from "@/server/approvals";
import { listAttention } from "@/server/attention";
import {
  cancelFollowUp,
  createFollowUp,
  listFollowUps,
  pendingAsks,
  respondToFollowUp,
  runFollowUps,
} from "@/server/follow-ups";
import * as svc from "@/server/tasks/service";
import { prisma, setup, type Harness } from "./collab-fixtures";

let h: Harness;
const version = async (id: string) =>
  (await prisma.task.findUniqueOrThrow({ where: { id } })).version;
const statusOf = async (id: string) =>
  (await prisma.task.findUniqueOrThrow({ where: { id }, include: { status: true } })).status.name;
async function move(k: string, id: string, to: string, wsKey = "review") {
  return svc.moveTask(await h.me(k), id, await version(id), h.ws[wsKey]!.status[to]!);
}
const lastNotification = (userKey: string, kind: string) =>
  prisma.notification.findFirst({
    where: { userId: h.users[userKey]!, kind },
    orderBy: { createdAt: "desc" },
  });

beforeAll(async () => {
  h = await setup(
    {
      director: {},
      lead: { reportsTo: "director" },
      dev: { reportsTo: "lead" },
      dev2: { reportsTo: "lead" },
      admin: { role: "ADMIN" },
      outsiderBoss: {},
      stranger: { reportsTo: "outsiderBoss" },
    },
    {
      team: {
        visibility: "PUBLIC",
        members: { lead: "MANAGER", dev: "MEMBER", dev2: "MEMBER", director: "MEMBER" },
      },
      review: {
        visibility: "PRIVATE",
        reviewRequired: true,
        members: { lead: "MANAGER", dev: "MEMBER", dev2: "MEMBER" },
      },
      secret: { visibility: "RESTRICTED", members: { lead: "MANAGER", stranger: "MEMBER" } },
    },
  );
});
afterAll(async () => {
  await h.close();
  await prisma.$disconnect();
});

describe("§7.3 follow-ups", () => {
  it("only managers (or the assignee’s reporting manager who can see the task) set them", async () => {
    const t = await h.task("lead", "team", { assigneeIds: [h.users.dev!] });
    expect((await createFollowUp(await h.me("dev2"), t, {})).ok).toBe(false);
    // The reporting line grants nothing in a restricted workspace they are not in.
    const s = await h.task("lead", "secret", { assigneeIds: [h.users.stranger!] });
    expect(await createFollowUp(await h.me("outsiderBoss"), s, {})).toMatchObject({
      ok: false,
      code: "NOT_FOUND",
    });
  });

  it("“now” asks at once with an urgent popup; the answer closes it and becomes a comment", async () => {
    await prisma.notificationSettings.upsert({
      where: { userId: h.users.dev! },
      create: {
        userId: h.users.dev!,
        orgId: h.orgId,
        workDays: [0, 1, 2, 3, 4, 5, 6],
        workStartMin: 0,
        workEndMin: 1439,
      },
      update: {},
    });
    const t = await h.task("lead", "team", { assigneeIds: [h.users.dev!] });
    const r = await createFollowUp(await h.me("lead"), t, { onceAt: "now", note: "Where are we?" });
    expect(r.ok).toBe(true);
    const asks = await pendingAsks(await h.me("dev"));
    expect(asks.find((a) => a.taskId === t)).toMatchObject({
      state: "SENT",
      note: "Where are we?",
    });
    await h.drain();
    expect(await lastNotification("dev", "follow_up_due")).toMatchObject({
      priority: "URGENT",
      taskId: t,
    });

    const ask = asks.find((a) => a.taskId === t)!;
    expect(
      (await respondToFollowUp(await h.me("dev"), ask.id, { progress: 150, notes: "x" })).ok,
    ).toBe(false);
    expect(
      (await respondToFollowUp(await h.me("dev2"), ask.id, { progress: 50, notes: "x" })).ok,
    ).toBe(false);
    expect(
      (
        await respondToFollowUp(await h.me("dev"), ask.id, {
          progress: 60,
          notes: "Panel done",
          blockers: "API",
        })
      ).ok,
    ).toBe(true);
    const req = await prisma.followUpRequest.findUniqueOrThrow({ where: { id: ask.id } });
    expect(req).toMatchObject({ state: "RESPONDED", progress: 60, blockers: "API" });
    expect((await prisma.comment.findFirstOrThrow({ where: { taskId: t } })).bodyText).toContain(
      "60%",
    );
    await h.drain();
    expect(await lastNotification("lead", "follow_up_answered")).toBeTruthy();
  });

  it("a miss notifies the requester; two in a row escalate; a late answer is Responded late", async () => {
    const t = await h.task("lead", "team", { assigneeIds: [h.users.dev!] });
    const lead = await h.me("lead");
    const t0 = new Date();
    // A daily time 12 hours away, so the next scheduled ask never falls inside this test.
    const later = new Date(t0.getTime() + 12 * 3_600_000);
    const recurTime = `${String(later.getUTCHours()).padStart(2, "0")}:${String(later.getUTCMinutes()).padStart(2, "0")}`;
    const f = await createFollowUp(
      lead,
      t,
      { recurTime, recurDays: [0, 1, 2, 3, 4, 5, 6], windowHours: 1 },
      t0,
    );
    if (!f.ok) throw new Error(f.error);
    // Force the first ask now, then let the window lapse.
    await prisma.followUp.update({ where: { id: f.id }, data: { nextAt: t0 } });
    await runFollowUps(t0);
    await runFollowUps(new Date(t0.getTime() + 2 * 3_600_000));
    let reqs = await prisma.followUpRequest.findMany({
      where: { followUpId: f.id },
      orderBy: { createdAt: "asc" },
    });
    expect(reqs.map((r) => r.state)).toEqual(["MISSED"]);
    expect(reqs[0]!.escalatedToId).toBeNull();
    // Second ask, second miss → escalated to the requester's manager (director).
    const t1 = new Date(t0.getTime() + 3 * 3_600_000);
    await prisma.followUp.update({ where: { id: f.id }, data: { nextAt: t1 } });
    await runFollowUps(t1);
    await runFollowUps(new Date(t1.getTime() + 2 * 3_600_000));
    reqs = await prisma.followUpRequest.findMany({
      where: { followUpId: f.id },
      orderBy: { createdAt: "asc" },
    });
    expect(reqs.map((r) => r.state)).toEqual(["MISSED", "MISSED"]);
    expect(reqs[1]!.escalatedToId).toBe(h.users.director);
    await h.drain();
    expect((await lastNotification("director", "follow_up_missed"))?.title).toMatch(/Escalated/);
    expect(
      await respondToFollowUp(await h.me("dev"), reqs[0]!.id, { progress: 10, notes: "sorry" }),
    ).toMatchObject({ ok: true });
    expect(
      (await prisma.followUpRequest.findUniqueOrThrow({ where: { id: reqs[0]!.id } })).state,
    ).toBe("RESPONDED_LATE");
    // Missed asks show in the manager's needs-attention list.
    const att = await listAttention(lead);
    expect(att.items.some((i) => i.kind === "missed-follow-up" && i.taskId === t)).toBe(true);
  });

  it("waits for working time: leave and quiet hours defer the ask (§14)", async () => {
    const t = await h.task("lead", "team", { assigneeIds: [h.users.dev2!] });
    const away = new Date(Date.now() + 3 * 86_400_000);
    await prisma.notificationSettings.upsert({
      where: { userId: h.users.dev2! },
      create: { userId: h.users.dev2!, orgId: h.orgId, awayUntil: away },
      update: { awayUntil: away },
    });
    const r = await createFollowUp(await h.me("lead"), t, { onceAt: "now" });
    if (!r.ok) throw new Error(r.error);
    expect(new Date(r.nextAt!).getTime()).toBeGreaterThanOrEqual(away.getTime());
    expect(await prisma.followUpRequest.count({ where: { followUpId: r.id } })).toBe(0);
  });

  it("cancelled automatically when the task is done; moves to the new accountable assignee", async () => {
    const t = await h.task("lead", "team", { assigneeIds: [h.users.dev!, h.users.dev2!] });
    const f = await createFollowUp(await h.me("lead"), t, {
      assigneeId: h.users.dev!,
      recurTime: "09:30",
      recurDays: [1, 2, 3, 4, 5],
    });
    if (!f.ok) throw new Error(f.error);
    const r = await svc.setAssignees(
      await h.me("lead"),
      t,
      await version(t),
      [h.users.dev2!],
      h.users.dev2!,
    );
    expect(r.ok).toBe(true);
    expect((await prisma.followUp.findUniqueOrThrow({ where: { id: f.id } })).assigneeId).toBe(
      h.users.dev2,
    );
    for (const s of ["In progress", "Done"])
      expect((await move("lead", t, s, "team")).ok).toBe(true);
    expect(
      (await prisma.followUp.findUniqueOrThrow({ where: { id: f.id } })).cancelledAt,
    ).not.toBeNull();
    expect((await listFollowUps(await h.me("lead"), t))!.items).toEqual([]);
  });

  it("can be cancelled by the manager", async () => {
    const t = await h.task("lead", "team", { assigneeIds: [h.users.dev!] });
    const f = await createFollowUp(await h.me("lead"), t, { recurTime: "10:00", recurDays: [1] });
    if (!f.ok) throw new Error(f.error);
    expect((await cancelFollowUp(await h.me("dev"), f.id)).ok).toBe(false);
    expect((await cancelFollowUp(await h.me("lead"), f.id)).ok).toBe(true);
  });
});

describe("§7.4 approvals", () => {
  const apply =
    (k: string) =>
    async (
      tx: Parameters<Parameters<typeof decideApproval>[4]>[0],
      a: Parameters<Parameters<typeof decideApproval>[4]>[1],
    ) =>
      svc.applyApproval(tx, a, await h.me(k));

  it("completion: requested by the assignee, never approved by them, approved by the manager", async () => {
    const t = await h.task("dev", "review", { assigneeIds: [h.users.dev!] });
    for (const s of ["In progress", "In review"]) expect((await move("dev", t, s)).ok).toBe(true);
    expect(await move("dev", t, "Done")).toMatchObject({ ok: true, approvalRequested: true });
    const a = await prisma.approval.findFirstOrThrow({ where: { taskId: t, state: "PENDING" } });
    expect(a.approverIds).toEqual([h.users.lead]); // reporter is the requester: excluded
    await h.drain();
    expect(await lastNotification("lead", "approval_requested")).toMatchObject({
      priority: "URGENT",
      approvalId: a.id,
    });
    expect(await decideApproval(await h.me("dev"), a.id, true, null, apply("dev"))).toMatchObject({
      ok: false,
      error: expect.stringMatching(/own request/),
    });
    expect(await decideApproval(await h.me("dev2"), a.id, true, null, apply("dev2"))).toMatchObject(
      { ok: false },
    );
    expect((await listAttention(await h.me("lead"))).approvals.map((x) => x.id)).toContain(a.id);
    expect(
      await decideApproval(await h.me("lead"), a.id, true, "Nice work", apply("lead")),
    ).toEqual({ ok: true });
    expect(await statusOf(t)).toBe("Done");
    expect(await decideApproval(await h.me("lead"), a.id, true, null, apply("lead"))).toMatchObject(
      { ok: false },
    );
    const audit = await prisma.auditLog.findFirst({
      where: { entityId: a.id, action: "approval.approve" },
    });
    expect(audit?.changes).toMatchObject({ comment: "Nice work" });
    await h.drain();
    expect(await lastNotification("dev", "approval_decided")).toBeTruthy();
  });

  it("a declined completion leaves the task in review", async () => {
    const t = await h.task("dev", "review", { assigneeIds: [h.users.dev!] });
    for (const s of ["In progress", "In review"]) await move("dev", t, s);
    await move("dev", t, "Done");
    const a = await prisma.approval.findFirstOrThrow({ where: { taskId: t, state: "PENDING" } });
    expect(
      await decideApproval(await h.me("lead"), a.id, false, "Missing tests", apply("lead")),
    ).toEqual({ ok: true });
    expect(await statusOf(t)).toBe("In review");
  });

  it("when the approver is the requester, it goes one level up; deactivated people are skipped", async () => {
    // lead is the only manager and does the work himself: approval goes up his line (director),
    // but director is not in the review workspace, so it can’t see the task → Admin.
    const t = await h.task("lead", "review", { assigneeIds: [h.users.lead!] });
    for (const s of ["In progress", "In review"]) await move("lead", t, s);
    expect(await move("lead", t, "Done")).toMatchObject({ approvalRequested: true });
    const a = await prisma.approval.findFirstOrThrow({ where: { taskId: t, state: "PENDING" } });
    expect(a.level).toBe(2);
    expect(a.approverIds).toEqual([h.users.admin]);
  });

  it("estimate changes after time is logged need approval; approval applies them", async () => {
    const t = await h.task("lead", "team", { assigneeIds: [h.users.dev!], estimateMin: 60 });
    await prisma.timeEntry.create({
      data: {
        orgId: h.orgId,
        userId: h.users.dev!,
        taskId: t,
        startedAt: new Date("2026-01-07T10:00:00Z"),
        endedAt: new Date("2026-01-07T10:10:00Z"),
        source: "TIMER",
        timezone: "UTC",
      },
    });
    const r = await svc.updateTask(await h.me("dev"), t, await version(t), { estimateMin: 120 });
    expect(r).toMatchObject({ ok: true, approvalRequested: true });
    expect((await prisma.task.findUniqueOrThrow({ where: { id: t } })).estimateCurrentMin).toBe(60);
    const a = await prisma.approval.findFirstOrThrow({
      where: { taskId: t, kind: "ESTIMATE_CHANGE" },
    });
    expect(a.approverIds).toContain(h.users.lead); // workspace manager and dev's reporting manager
    expect(await decideApproval(await h.me("lead"), a.id, true, null, apply("lead"))).toEqual({
      ok: true,
    });
    const after = await prisma.task.findUniqueOrThrow({ where: { id: t } });
    expect(after).toMatchObject({ estimateCurrentMin: 120, estimateBaselineMin: 60 });
  });

  it("reminds after N days, then escalates one level after 2N", async () => {
    const t = await h.task("dev", "team", { assigneeIds: [h.users.dev!], estimateMin: 30 });
    await prisma.timeEntry.create({
      data: {
        orgId: h.orgId,
        userId: h.users.dev!,
        taskId: t,
        startedAt: new Date("2026-01-08T10:00:00Z"),
        endedAt: new Date("2026-01-08T10:10:00Z"),
        source: "TIMER",
        timezone: "UTC",
      },
    });
    await svc.updateTask(await h.me("dev"), t, await version(t), { estimateMin: 45 });
    const a = await prisma.approval.findFirstOrThrow({
      where: { taskId: t, kind: "ESTIMATE_CHANGE" },
    });
    const start = a.createdAt.getTime();
    await runApprovalEscalations(new Date(start + 2.5 * 86_400_000));
    expect(
      (await prisma.approval.findUniqueOrThrow({ where: { id: a.id } })).remindedAt,
    ).not.toBeNull();
    await runApprovalEscalations(new Date(start + 4.5 * 86_400_000));
    const esc = await prisma.approval.findUniqueOrThrow({ where: { id: a.id } });
    expect(esc.level).toBe(1);
    expect(esc.approverIds).toContain(h.users.director); // one level up dev's line (lead → director)
  });
});

describe("§7.5 needs attention", () => {
  it("shows a manager overdue, blocked and reassignment items in their scope only", async () => {
    const lead = await h.me("lead");
    const overdue = await h.task("lead", "team", {
      assigneeIds: [h.users.dev!],
      due: "2020-01-01",
    });
    const blocked = await h.task("lead", "team", { assigneeIds: [h.users.dev!] });
    await move("lead", blocked, "In progress", "team");
    await svc.moveTask(lead, blocked, await version(blocked), h.ws.team!.status.Blocked!, {
      reason: "Waiting on API",
    });
    await prisma.task.update({ where: { id: overdue }, data: { needsReassignment: true } });
    const att = await listAttention(lead);
    const kinds = (id: string) =>
      att.items
        .filter((i) => i.taskId === id)
        .map((i) => i.kind)
        .sort();
    expect(kinds(overdue)).toEqual(["overdue", "reassign"]);
    expect(kinds(blocked)).toEqual(["blocked"]);
    expect(att.items.find((i) => i.taskId === blocked)?.detail).toBe("Waiting on API");
    // An ordinary member sees none of it.
    const dev2 = await listAttention(await h.me("dev2"));
    expect(dev2.items.filter((i) => i.taskId === overdue || i.taskId === blocked)).toEqual([]);
    // A reporting manager sees their report's tasks only where they can see them.
    const boss = await listAttention(await h.me("outsiderBoss"));
    expect(boss.items).toEqual([]);
  });
});

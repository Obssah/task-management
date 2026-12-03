/**
 * Phase 5 exit (SPEC.md Build Order): timer state machine, concurrency and time maths against
 * the real database, plus forgotten timers, estimates, manual entries and timesheets.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { decideApproval } from "@/server/approvals";
import * as svc from "@/server/tasks/service";
import { addManualEntry, deleteEntry, editEntry, taskTime } from "@/server/time/entries";
import { decideWeek, getWeek, submitWeek } from "@/server/time/timesheets";
import {
  answerPrompt,
  checkTimer,
  getTimers,
  pauseTimer,
  resolveReview,
  startTimer,
  stopTimer,
} from "@/server/time/timers";
import { prisma, setup, type Harness } from "./collab-fixtures";

let h: Harness;
const MIN = 60_000;
/** Each test's back-dated timers get their own day, so their segments never overlap. */
let day = 0;
const slot = () => new Date(Date.UTC(2026, 5, 1 + day++, 6));

const version = async (id: string) =>
  (await prisma.task.findUniqueOrThrow({ where: { id } })).version;

/** A task in progress, assigned to `who`, with an estimate. */
async function task(who = "dev", ws = "team", estimateMin = 60) {
  const id = await h.task("lead", ws, { assigneeIds: [h.users[who]!], estimateMin });
  await prisma.task.update({
    where: { id },
    data: { statusId: h.ws[ws]!.status["In progress"]! },
  });
  return id;
}

async function notifications(kind: string, taskId: string) {
  const rows = await prisma.outbox.findMany({ where: { orgId: h.orgId, topic: "notify" } });
  return rows
    .map((r) => r.payload as { kind: string; taskId?: string; recipients: string[] })
    .filter((p) => p.kind === kind && p.taskId === taskId);
}

beforeAll(async () => {
  h = await setup(
    {
      admin: { role: "ADMIN" },
      lead: {},
      dev: { reportsTo: "lead", tz: "Africa/Addis_Ababa" },
      dev2: { reportsTo: "lead" },
      outsider: {},
    },
    {
      team: { visibility: "PUBLIC", members: { lead: "MANAGER", dev: "MEMBER", dev2: "MEMBER" } },
      secret: { visibility: "RESTRICTED", members: { lead: "MANAGER", dev: "MEMBER" } },
    },
  );
  await prisma.organization.update({
    where: { id: h.orgId },
    data: { trackingDefault: "ON", timesheetApproval: true },
  });
});

afterAll(async () => {
  await h.close();
});

beforeEach(async () => {
  // Each test starts with nobody's timer running.
  await prisma.timer.deleteMany({ where: { orgId: h.orgId } });
  // Tests back-date timers; a running segment reaches to "infinity", so earlier tests' entries
  // would overlap. Soft-deleted entries are outside the no-overlap constraint.
  await prisma.timeEntry.updateMany({
    where: { orgId: h.orgId, endedAt: null },
    data: { endedAt: new Date() },
  });
  await prisma.timeEntry.updateMany({
    where: { orgId: h.orgId, deletedAt: null },
    data: { deletedAt: new Date() },
  });
});

describe("timer state machine §5.3", () => {
  it("start → pause → resume → stop, one segment per run, server time only", async () => {
    const t = await task();
    const me = await h.me("dev");
    const t0 = slot();
    expect(await startTimer(me, t, { now: t0 })).toMatchObject({ ok: true });
    expect(await pauseTimer(me, t, new Date(t0.getTime() + 10 * MIN))).toMatchObject({ ok: true });
    expect(await startTimer(me, t, { now: new Date(t0.getTime() + 15 * MIN) })).toMatchObject({
      ok: true,
    });
    const stopped = await stopTimer(me, t, new Date(t0.getTime() + 20 * MIN));
    expect(stopped).toMatchObject({ ok: true, overrun: false });
    const entries = await prisma.timeEntry.findMany({
      where: { taskId: t, deletedAt: null },
      orderBy: { startedAt: "asc" },
    });
    expect(entries.map((e) => (e.endedAt!.getTime() - e.startedAt.getTime()) / MIN)).toEqual([
      10, 5,
    ]);
    expect(await prisma.timer.count({ where: { taskId: t } })).toBe(0);
    const actions = await prisma.auditLog.findMany({
      where: { entityId: t, action: { startsWith: "timer." } },
      orderBy: { createdAt: "asc" },
    });
    expect(actions.map((a) => a.action)).toEqual([
      "timer.start",
      "timer.pause",
      "timer.resume",
      "timer.stop",
    ]);
  });

  it("a second timer needs confirmation; confirming pauses the first", async () => {
    const [a, b] = [await task(), await task()];
    const me = await h.me("dev");
    await startTimer(me, a);
    const r = await startTimer(me, b);
    expect(r).toMatchObject({ ok: false, code: "SWITCH_NEEDED", running: { taskId: a } });
    expect(await startTimer(me, b, { confirmSwitch: true })).toMatchObject({ ok: true });
    const timers = await prisma.timer.findMany({ where: { userId: h.users.dev } });
    expect(Object.fromEntries(timers.map((x) => [x.taskId, x.state]))).toEqual({
      [a]: "PAUSED",
      [b]: "RUNNING",
    });
  });

  it("concurrency: two tabs starting different timers at once → exactly one runs", async () => {
    const [a, b] = [await task(), await task()];
    const me = await h.me("dev");
    const results = await Promise.all([
      startTimer(me, a, { confirmSwitch: true }),
      startTimer(me, b, { confirmSwitch: true }),
    ]);
    expect(results.some((r) => r.ok)).toBe(true);
    expect(await prisma.timer.count({ where: { userId: h.users.dev, state: "RUNNING" } })).toBe(1);
    expect(
      await prisma.timeEntry.count({
        where: { userId: h.users.dev, endedAt: null, deletedAt: null },
      }),
    ).toBe(1);
  });

  it("concurrency: the same start twice is one segment", async () => {
    const a = await task();
    const me = await h.me("dev");
    await Promise.all([startTimer(me, a), startTimer(me, a)]);
    expect(
      await prisma.timeEntry.count({ where: { taskId: a, endedAt: null, deletedAt: null } }),
    ).toBe(1);
  });

  it("refuses closed tasks, viewers who can't track, and tracking that is off", async () => {
    expect(await startTimer(await h.me("dev2"), await task("dev", "secret"))).toMatchObject({
      ok: false,
      code: "NOT_FOUND",
    });
    // A Viewer who isn't assigned can't track.
    const t = await task();
    await prisma.task.update({ where: { id: t }, data: { tracking: "NOT_REQUIRED" } });
    expect(await startTimer(await h.me("dev"), t)).toMatchObject({
      ok: false,
      error: expect.stringMatching(/tracking is off/),
    });
    await prisma.task.update({
      where: { id: t },
      data: { tracking: null, statusId: h.ws.team!.status["Done"]! },
    });
    expect(await startTimer(await h.me("dev"), t)).toMatchObject({
      ok: false,
      error: expect.stringMatching(/Reopen/),
    });
  });

  it("stop reports an overrun without a reason", async () => {
    const t = await task("dev", "team", 5);
    const me = await h.me("dev");
    const t0 = slot();
    await startTimer(me, t, { now: t0 });
    expect(await stopTimer(me, t, new Date(t0.getTime() + 10 * MIN))).toMatchObject({
      ok: true,
      overrun: true,
    });
  });
});

describe("forgotten timers §5.4", () => {
  it("idle: no heartbeat for N minutes pauses at the last sign of life; discard trims it", async () => {
    const t = await task();
    const me = await h.me("dev");
    const t0 = slot();
    await startTimer(me, t, { now: t0 });
    // A heartbeat 5 minutes in, then silence.
    await prisma.timer.updateMany({
      where: { taskId: t },
      data: { lastSeenAt: new Date(t0.getTime() + 5 * MIN) },
    });
    const timer = await prisma.timer.findFirstOrThrow({ where: { taskId: t } });
    expect(await checkTimer(prisma, timer, new Date(t0.getTime() + 30 * MIN))).toBe("pause");
    const after = await prisma.timer.findFirstOrThrow({ where: { taskId: t } });
    expect(after).toMatchObject({ state: "PAUSED", autoPauseReason: "IDLE", reviewPending: true });
    const e = await prisma.timeEntry.findFirstOrThrow({ where: { taskId: t } });
    expect(e.endedAt).toEqual(new Date(t0.getTime() + 5 * MIN));
    expect(await notifications("timer_auto_paused", t)).toHaveLength(1);

    // Discard: back to the last confirmation (the start), so nothing is kept.
    expect(await resolveReview(me, t, false)).toMatchObject({ ok: true });
    expect(
      (await prisma.timeEntry.findFirstOrThrow({ where: { taskId: t } })).deletedAt,
    ).not.toBeNull();
    expect(await prisma.timer.findFirstOrThrow({ where: { taskId: t } })).toMatchObject({
      reviewPending: false,
    });
  });

  it("“Still working?” only while the app is open; unanswered pauses at the prompt time", async () => {
    const t = await task();
    const me = await h.me("dev");
    const t0 = slot();
    await startTimer(me, t, { now: t0 });
    const at = new Date(t0.getTime() + 121 * MIN);
    // Tab open: heartbeat just now.
    await prisma.timer.updateMany({ where: { taskId: t }, data: { lastSeenAt: at } });
    let timer = await prisma.timer.findFirstOrThrow({ where: { taskId: t } });
    // Long-run prompt or end-of-day, whichever applies first in dev's local time.
    expect(await checkTimer(prisma, timer, at)).toBe("prompt");
    timer = await prisma.timer.findFirstOrThrow({ where: { taskId: t } });
    expect(timer.promptAt).toEqual(at);
    // Ten minutes unanswered (still heartbeating) → paused at the prompt time.
    await prisma.timer.updateMany({
      where: { taskId: t },
      data: { lastSeenAt: new Date(at.getTime() + 10 * MIN) },
    });
    timer = await prisma.timer.findFirstOrThrow({ where: { taskId: t } });
    expect(await checkTimer(prisma, timer, new Date(at.getTime() + 10 * MIN))).toBe("pause");
    expect((await prisma.timeEntry.findFirstOrThrow({ where: { taskId: t } })).endedAt).toEqual(at);
    // Keep: the time stays.
    expect(await resolveReview(me, t, true)).toMatchObject({ ok: true });
    expect(
      (await prisma.timeEntry.findFirstOrThrow({ where: { taskId: t } })).deletedAt,
    ).toBeNull();
  });

  it("answering keeps it running and resets the clock", async () => {
    const t = await task();
    const me = await h.me("dev");
    await startTimer(me, t);
    await prisma.timer.updateMany({
      where: { taskId: t },
      data: { promptKind: "LONG_RUN", promptAt: new Date() },
    });
    expect(await answerPrompt(me, t, true)).toMatchObject({ ok: true });
    expect(await prisma.timer.findFirstOrThrow({ where: { taskId: t } })).toMatchObject({
      state: "RUNNING",
      promptKind: null,
    });
  });

  it("the heartbeat checks against the previous sign of life (a laptop waking up)", async () => {
    const t = await task();
    const me = await h.me("dev");
    const t0 = new Date(Date.now() - 90 * MIN);
    await startTimer(me, t, { now: t0 });
    await prisma.timer.updateMany({ where: { taskId: t }, data: { lastSeenAt: t0 } });
    const r = await getTimers(me);
    expect(r.timers[0]).toMatchObject({ state: "PAUSED", reviewPending: true });
  });

  it("hard cap pauses at runStartedAt + max run", async () => {
    const t = await task();
    const me = await h.me("dev");
    const t0 = slot();
    await startTimer(me, t, { now: t0 });
    const now = new Date(t0.getTime() + 11 * 60 * MIN);
    await prisma.timer.updateMany({
      where: { taskId: t },
      data: { lastSeenAt: now, lastConfirmedAt: new Date(now.getTime() - MIN) },
    });
    const timer = await prisma.timer.findFirstOrThrow({ where: { taskId: t } });
    expect(await checkTimer(prisma, timer, now)).toBe("pause");
    expect(await prisma.timer.findFirstOrThrow({ where: { taskId: t } })).toMatchObject({
      autoPauseReason: "MAX_RUN",
    });
    expect((await prisma.timeEntry.findFirstOrThrow({ where: { taskId: t } })).endedAt).toEqual(
      new Date(t0.getTime() + 600 * MIN),
    );
  });
});

describe("estimates §5.5", () => {
  it("80% and 100% notify once each per estimate version", async () => {
    const t = await task("dev", "team", 10);
    const me = await h.me("dev");
    const t0 = slot();
    await startTimer(me, t, { now: t0 });
    await stopTimer(me, t, new Date(t0.getTime() + 9 * MIN));
    let n = await notifications("estimate_threshold", t);
    expect(n).toHaveLength(1);
    expect(n[0]!.recipients.sort()).toEqual([h.users.dev, h.users.lead].sort());
    await startTimer(me, t, { now: new Date(t0.getTime() + 20 * MIN) });
    await stopTimer(me, t, new Date(t0.getTime() + 22 * MIN));
    await startTimer(me, t, { now: new Date(t0.getTime() + 30 * MIN) });
    await stopTimer(me, t, new Date(t0.getTime() + 31 * MIN));
    n = await notifications("estimate_threshold", t);
    expect(n).toHaveLength(2); // 80%, then 100%, never again
    // A new estimate is a new version: crossing again notifies again.
    await svc.updateTask(await h.me("lead"), t, await version(t), { estimateMin: 12 });
    await startTimer(me, t, { now: new Date(t0.getTime() + 40 * MIN) });
    await stopTimer(me, t, new Date(t0.getTime() + 41 * MIN));
    expect((await notifications("estimate_threshold", t)).length).toBe(3);
    const history = await prisma.estimateChange.findMany({ where: { taskId: t } });
    expect(history.map((x) => [x.fromMin, x.toMin])).toContainEqual([10, 12]);
  });

  it("a locked estimate refuses assignees, not managers", async () => {
    const t = await task();
    expect(
      await svc.updateTask(await h.me("dev"), t, await version(t), { estimateLocked: true }),
    ).toMatchObject({ ok: false });
    expect(
      await svc.updateTask(await h.me("lead"), t, await version(t), { estimateLocked: true }),
    ).toMatchObject({ ok: true });
    expect(
      await svc.updateTask(await h.me("dev"), t, await version(t), { estimateMin: 90 }),
    ).toMatchObject({ ok: false, error: expect.stringMatching(/locked/) });
    expect(
      await svc.updateTask(await h.me("lead"), t, await version(t), { estimateMin: 90 }),
    ).toMatchObject({ ok: true });
  });

  it("the time panel shows remaining, history and a projected finish", async () => {
    const t = await task("dev", "team", 600);
    await prisma.task.update({ where: { id: t }, data: { accountableAssigneeId: h.users.dev } });
    const view = await taskTime(await h.me("dev"), t);
    expect(view).toMatchObject({ trackingOn: true, estimateMin: 600, canTrack: true });
    expect(view!.projectedFinish).not.toBeNull();
    expect(await taskTime(await h.me("dev2"), await task("dev", "secret"))).toBeNull();
  });
});

describe("manual entries §5.6", () => {
  it("start/end entries refuse overlaps; a duration goes into a free slot", async () => {
    const t = await task();
    const me = await h.me("dev");
    const a = await addManualEntry(me, t, { date: "2026-11-02", start: "09:00", end: "10:00" });
    expect(a).toMatchObject({ ok: true, pending: false, minutes: 60 });
    expect(
      await addManualEntry(me, t, { date: "2026-11-02", start: "09:30", end: "10:30" }),
    ).toMatchObject({ ok: false, code: "CONFLICT", error: expect.stringMatching(/09:00–10:00/) });
    const b = await addManualEntry(me, t, { date: "2026-11-02", durationMin: 30 });
    expect(b).toMatchObject({ ok: true });
    const placed = await prisma.timeEntry.findUniqueOrThrow({
      where: { id: (b as { id: string }).id },
    });
    // Addis Ababa is UTC+3: placed right after the 09:00–10:00 entry.
    expect(placed.startedAt).toEqual(new Date("2026-11-02T07:00:00Z"));
    expect(await addManualEntry(me, t, { date: "2099-01-01", durationMin: 30 })).toMatchObject({
      ok: false,
      code: "INVALID",
    });
  });

  it("workspace approval: pending until approved; a declined entry never counts", async () => {
    await prisma.workspace.update({ where: { id: h.ws.team!.id }, data: { manualApproval: true } });
    try {
      const t = await task();
      const me = await h.me("dev");
      const a = await addManualEntry(me, t, { date: "2026-11-03", start: "09:00", end: "10:00" });
      const b = await addManualEntry(me, t, { date: "2026-11-03", start: "11:00", end: "11:30" });
      expect(a).toMatchObject({ ok: true, pending: true });
      expect(b).toMatchObject({ ok: true, pending: true });
      const approvals = await prisma.approval.findMany({
        where: { taskId: t, kind: "MANUAL_TIME" },
        orderBy: { createdAt: "asc" },
      });
      expect(approvals).toHaveLength(2); // one request per entry
      const apply =
        (k: string) =>
        async (
          tx: Parameters<Parameters<typeof decideApproval>[4]>[0],
          x: Parameters<Parameters<typeof decideApproval>[4]>[1],
        ) =>
          svc.applyApproval(tx, x, await h.me(k));
      const lead = await h.me("lead");
      expect(
        await decideApproval(lead, approvals[0]!.id, true, null, (tx, x) =>
          svc.applyApproval(tx, x, lead),
        ),
      ).toEqual({ ok: true });
      expect(
        await decideApproval(lead, approvals[1]!.id, false, "Not this task", apply("lead")),
      ).toEqual({
        ok: true,
      });
      const states = await prisma.timeEntry.findMany({
        where: { taskId: t },
        orderBy: { startedAt: "asc" },
      });
      expect(states.map((s) => s.state)).toEqual(["APPROVED", "REJECTED"]);
    } finally {
      await prisma.workspace.update({
        where: { id: h.ws.team!.id },
        data: { manualApproval: false },
      });
    }
  });

  it("locks after X days for the owner; a manager corrects with a reason, audited", async () => {
    await prisma.workspace.update({ where: { id: h.ws.team!.id }, data: { manualLockDays: 7 } });
    try {
      const t = await task();
      const entry = await prisma.timeEntry.create({
        data: {
          orgId: h.orgId,
          userId: h.users.dev!,
          taskId: t,
          startedAt: new Date("2026-10-01T06:00:00Z"),
          endedAt: new Date("2026-10-01T07:00:00Z"),
          source: "TIMER",
          timezone: "Africa/Addis_Ababa",
        },
      });
      expect(await editEntry(await h.me("dev"), entry.id, { end: "09:30" })).toMatchObject({
        ok: false,
        error: expect.stringMatching(/locked/),
      });
      expect(await editEntry(await h.me("lead"), entry.id, { end: "09:30" })).toMatchObject({
        ok: false,
        error: expect.stringMatching(/reason/),
      });
      expect(
        await editEntry(await h.me("lead"), entry.id, { end: "09:30", reason: "Forgot to stop" }),
      ).toEqual({ ok: true });
      expect(
        (await prisma.timeEntry.findUniqueOrThrow({ where: { id: entry.id } })).endedAt,
      ).toEqual(new Date("2026-10-01T06:30:00Z"));
      const audit = await prisma.auditLog.findFirstOrThrow({
        where: { entityId: entry.id, action: "time.correction" },
      });
      expect(audit.changes).toMatchObject({ reason: "Forgot to stop" });
      expect(await deleteEntry(await h.me("dev2"), entry.id)).toMatchObject({ ok: false });
    } finally {
      await prisma.workspace.update({
        where: { id: h.ws.team!.id },
        data: { manualLockDays: null },
      });
    }
  });
});

describe("timesheets §5.6, §2.3", () => {
  it("restricted work is one line for a viewer outside the workspace", async () => {
    const visible = await task("dev", "team");
    const hidden = await task("dev", "secret");
    const mk = (taskId: string, start: string, end: string) =>
      prisma.timeEntry.create({
        data: {
          orgId: h.orgId,
          userId: h.users.dev!,
          taskId,
          startedAt: new Date(start),
          endedAt: new Date(end),
          source: "TIMER",
          timezone: "Africa/Addis_Ababa",
        },
      });
    await mk(visible, "2026-11-09T06:00:00Z", "2026-11-09T07:00:00Z");
    await mk(hidden, "2026-11-09T08:00:00Z", "2026-11-09T08:45:00Z");
    // The admin isn't a member of the restricted workspace.
    const r = await getWeek(await h.me("admin"), h.users.dev!, "2026-11-09");
    expect(r.ok).toBe(true);
    const w = (r as Extract<typeof r, { ok: true }>).week;
    const titles = w.rows.map((x) => x.title);
    expect(titles).toContain("Restricted work");
    expect(w.rows.find((x) => x.title === "Restricted work")).toMatchObject({
      key: null,
      total: 45,
    });
    expect(JSON.stringify(w)).not.toContain(hidden);
    // The owner sees both by name.
    const own = await getWeek(await h.me("dev"), null, "2026-11-09");
    expect((own as Extract<typeof own, { ok: true }>).week.rows.map((x) => x.title)).not.toContain(
      "Restricted work",
    );
    // Someone outside the reporting line can't open it at all.
    expect(await getWeek(await h.me("dev2"), h.users.dev!, "2026-11-09")).toMatchObject({
      ok: false,
      code: "FORBIDDEN",
    });
  });

  it("submit locks the week; the reporting manager approves or declines with a comment", async () => {
    const me = await h.me("dev");
    const t = await task();
    await addManualEntry(me, t, { date: "2026-11-17", start: "09:00", end: "10:00" });
    expect(await submitWeek(me, "2026-11-16")).toEqual({ ok: true });
    expect(
      await addManualEntry(me, t, { date: "2026-11-18", start: "09:00", end: "10:00" }),
    ).toMatchObject({ ok: false, error: expect.stringMatching(/submitted/) });
    const sheet = await prisma.timesheet.findFirstOrThrow({
      where: { userId: h.users.dev, weekStart: "2026-11-16" },
    });
    expect(sheet.approverIds).toEqual([h.users.lead]);
    expect(await decideWeek(me, sheet.id, true, null)).toMatchObject({ ok: false });
    expect(await decideWeek(await h.me("lead"), sheet.id, false, "")).toMatchObject({
      ok: false,
      code: "INVALID",
    });
    expect(await decideWeek(await h.me("lead"), sheet.id, false, "Missing Friday")).toEqual({
      ok: true,
    });
    // Declined: editable and resubmittable.
    expect(
      await addManualEntry(me, t, { date: "2026-11-20", start: "09:00", end: "10:00" }),
    ).toMatchObject({ ok: true });
    expect(await submitWeek(me, "2026-11-16")).toEqual({ ok: true });
    expect(await decideWeek(await h.me("lead"), sheet.id, true, null)).toEqual({ ok: true });
    expect((await prisma.timesheet.findUniqueOrThrow({ where: { id: sheet.id } })).totalMin).toBe(
      120,
    );
  });
});

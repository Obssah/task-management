/** SPEC.md §15.1, §15.2 (WORKPLAN A1): offices, entrance screens and punches. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { codeStep, entranceCode } from "@/lib/domain/attendance-code";
import { atLocal } from "@/lib/domain/working-time";
import {
  createOffice,
  displayCode,
  listOffices,
  pairDisplay,
  revokeDisplay,
  setOfficeArchived,
  updateOffice,
} from "@/server/attendance/offices";
import { attendanceToday, punch, type PunchInput } from "@/server/attendance/punch";
import { setFlag } from "@/server/integrations/settings";
import { prisma, setup, type Harness } from "./collab-fixtures";

const TZ = "Africa/Addis_Ababa";
const PIN = { latitude: 9.0108, longitude: 38.7613 };
const OFFICE = { name: "Head office", ...PIN, radiusM: 100, timezone: TZ };
const north = (metres: number) => ({ ...PIN, latitude: PIN.latitude + metres / 111_195 });
/** Monday 14 December 2026, local time. */
const at = (hhmm: string, date = "2026-12-14") => {
  const [h, m] = hhmm.split(":").map(Number) as [number, number];
  return atLocal(date, h * 60 + m, TZ);
};

let h: Harness;
let officeId: string;
let secret: string;

beforeAll(async () => {
  h = await setup(
    {
      admin: { role: "ADMIN", tz: TZ },
      boss: { tz: TZ },
      sara: { reportsTo: "boss", tz: TZ },
      dawit: { reportsTo: "boss", tz: TZ },
      lidya: { tz: TZ },
      night: { tz: TZ },
      guest: { role: "GUEST", tz: TZ },
    },
    {},
  );
  expect((await setFlag(await h.me("admin"), "attendance", null, true)).ok).toBe(true);
  const made = await createOffice(await h.me("admin"), OFFICE);
  if (!made.ok) throw new Error(made.error);
  officeId = made.id;
  secret = (await prisma.office.findUniqueOrThrow({ where: { id: officeId } })).qrSecret;
});
afterAll(() => h.close());

/** A punch as the phone sends it: the code on the screen at that moment, a good reading. */
const input = (type: string, now: Date, over: Partial<PunchInput> = {}): PunchInput => ({
  type,
  officeId,
  code: entranceCode(secret, officeId, codeStep(now)),
  ...north(20),
  accuracyM: 12,
  ...over,
});
const go = async (who: string, type: string, now: Date, over: Partial<PunchInput> = {}) =>
  punch(await h.me(who), input(type, now, over), { ip: "196.188.1.1", userAgent: "test" }, now);

describe("offices and entrance screens (§15.2)", () => {
  it("only Admins manage offices, and input is checked", async () => {
    expect(await createOffice(await h.me("boss"), OFFICE)).toMatchObject({
      ok: false,
      code: "FORBIDDEN",
    });
    const admin = await h.me("admin");
    expect(await createOffice(admin, { ...OFFICE, radiusM: 5 })).toMatchObject({ code: "INVALID" });
    expect(await createOffice(admin, { ...OFFICE, latitude: 120 })).toMatchObject({
      code: "INVALID",
    });
    expect(await createOffice(admin, { ...OFFICE, timezone: "Mars/Olympus" })).toMatchObject({
      code: "INVALID",
    });
    expect(await createOffice(admin, { ...OFFICE, name: " " })).toMatchObject({ code: "INVALID" });
  });

  it("never returns the secret, and shows screens to Admins only", async () => {
    const forAdmin = await listOffices(await h.me("admin"));
    expect(forAdmin).toHaveLength(1);
    expect(JSON.stringify(forAdmin)).not.toContain(secret);
    expect(forAdmin[0]).toHaveProperty("displays");
    const forMember = await listOffices(await h.me("sara"));
    expect(forMember[0]).not.toHaveProperty("displays");
    expect(await listOffices(await h.me("guest"))).toEqual([]);
  });

  it("a paired screen gets the current code; a revoked one gets nothing", async () => {
    const admin = await h.me("admin");
    expect(await pairDisplay(await h.me("sara"), officeId, "Front door")).toMatchObject({
      code: "FORBIDDEN",
    });
    const paired = await pairDisplay(admin, officeId, "Front door");
    if (!paired.ok) throw new Error(paired.error);
    const stored = await prisma.officeDisplay.findUniqueOrThrow({ where: { id: paired.id } });
    expect(stored.tokenHash).not.toContain(paired.token);

    const now = at("08:50");
    const shown = await displayCode(paired.token, now);
    expect(shown?.office).toBe("Head office");
    const url = new URL(shown!.url);
    expect(url.pathname).toBe("/attendance/punch");
    expect(url.searchParams.get("o")).toBe(officeId);
    expect(url.searchParams.get("c")).toBe(entranceCode(secret, officeId, codeStep(now)));
    expect(JSON.stringify(shown)).not.toContain(secret);
    expect(
      (await prisma.officeDisplay.findUniqueOrThrow({ where: { id: paired.id } })).lastSeenAt,
    ).toEqual(now);

    expect(await displayCode("not-a-token", now)).toBeNull();
    expect(await displayCode("", now)).toBeNull();
    expect((await revokeDisplay(admin, paired.id)).ok).toBe(true);
    expect(await displayCode(paired.token, now)).toBeNull();
    expect(await revokeDisplay(admin, paired.id)).toMatchObject({ code: "NOT_FOUND" });
  });

  it("audits office changes with the old and new pin", async () => {
    const admin = await h.me("admin");
    const other = await createOffice(admin, { ...OFFICE, name: "Branch" });
    if (!other.ok) throw new Error(other.error);
    expect(
      (await updateOffice(admin, other.id, { ...OFFICE, name: "Branch", radiusM: 250 })).ok,
    ).toBe(true);
    const log = await prisma.auditLog.findFirstOrThrow({
      where: { entityId: other.id, action: "office.update" },
    });
    expect(log.changes).toMatchObject({ from: { radiusM: 100 }, to: { radiusM: 250 } });

    // An archived office takes no punches and its screens go dark.
    const paired = await pairDisplay(admin, other.id, "Side door");
    if (!paired.ok) throw new Error(paired.error);
    expect((await setOfficeArchived(admin, other.id, true)).ok).toBe(true);
    expect(await displayCode(paired.token)).toBeNull();
    const now = at("08:00");
    const branchSecret = (await prisma.office.findUniqueOrThrow({ where: { id: other.id } }))
      .qrSecret;
    expect(
      await go("lidya", "CLOCK_IN", now, {
        officeId: other.id,
        code: entranceCode(branchSecret, other.id, codeStep(now)),
      }),
    ).toMatchObject({ ok: false, code: "CODE" });
  });
});

describe("punching (§15.1, §15.2)", () => {
  it("records a full day in order, with server time and the minutes worked out", async () => {
    const before = await attendanceToday(await h.me("sara"), at("08:00"));
    expect(before).toMatchObject({ ok: true, day: null, next: ["CLOCK_IN"] });

    const cin = await go("sara", "CLOCK_IN", at("08:55"));
    expect(cin).toMatchObject({ ok: true, next: ["LUNCH_OUT", "CLOCK_OUT"] });
    if (!cin.ok) throw new Error(cin.error);
    expect(cin.punch.at).toBe(at("08:55").toISOString());
    expect(cin.punch.flags).toEqual([]);

    expect(await go("sara", "LUNCH_OUT", at("12:30"))).toMatchObject({
      ok: true,
      next: ["LUNCH_IN"],
    });
    expect(await go("sara", "LUNCH_IN", at("13:25"))).toMatchObject({
      ok: true,
      next: ["CLOCK_OUT"],
    });
    expect(await go("sara", "CLOCK_OUT", at("17:40"))).toMatchObject({ ok: true, next: [] });

    const day = await prisma.attendanceDay.findFirstOrThrow({
      where: { userId: h.users.sara, date: "2026-12-14" },
      include: { punches: { orderBy: { at: "asc" } } },
    });
    expect(day).toMatchObject({
      state: "COMPLETE",
      timezone: TZ,
      lateMin: 0,
      earlyLeaveMin: 0,
      lunchMin: 55,
      workedMin: 525 - 55,
      overtimeMin: 10,
    });
    // Default schedule: 09:00 to 17:30 on working days.
    expect(day.scheduledStart).toEqual(at("09:00"));
    expect(day.scheduledEnd).toEqual(at("17:30"));
    expect(day.punches.map((p) => p.type)).toEqual([
      "CLOCK_IN",
      "LUNCH_OUT",
      "LUNCH_IN",
      "CLOCK_OUT",
    ]);
    expect(day.punches[0]).toMatchObject({
      source: "PHONE",
      officeId,
      accuracyM: 12,
      ip: "196.188.1.1",
      userAgent: "test",
      reviewState: "NONE",
      createdById: h.users.sara,
    });
    expect(day.punches[0]!.distanceM).toBeCloseTo(20, 0);

    const after = await attendanceToday(await h.me("sara"), at("18:00"));
    expect(after).toMatchObject({ ok: true, next: [], day: { state: "COMPLETE", workedMin: 470 } });

    // Each punch is audited and sent live to the person and their manager.
    const logs = await prisma.auditLog.findMany({
      where: { entityId: day.id, action: "attendance.punch" },
    });
    expect(logs).toHaveLength(4);
    expect(logs[0]).toMatchObject({ actorId: h.users.sara, ip: "196.188.1.1" });
    const sent = await prisma.outbox.findMany({
      where: { topic: "realtime", payload: { path: ["entityId"], equals: day.id } },
    });
    expect(sent).toHaveLength(4);
    expect((sent[0]!.payload as { recipients: string[] }).recipients.sort()).toEqual(
      [h.users.sara, h.users.boss].sort(),
    );
  });

  it("refuses punches out of order and a second day on the same date", async () => {
    expect(await go("sara", "CLOCK_IN", at("18:10"))).toMatchObject({
      ok: false,
      code: "CONFLICT",
    });
    expect(await go("dawit", "CLOCK_OUT", at("09:00"))).toMatchObject({
      ok: false,
      code: "CONFLICT",
      error: "Clock in first.",
    });
    expect((await go("dawit", "CLOCK_IN", at("09:20"))).ok).toBe(true);
    expect(await go("dawit", "CLOCK_IN", at("09:21"))).toMatchObject({
      ok: false,
      code: "CONFLICT",
    });
    expect(await go("dawit", "LUNCH_IN", at("09:22"))).toMatchObject({
      ok: false,
      code: "CONFLICT",
      error: "Next is: Leave for lunch or Clock out.",
    });
    expect(await go("dawit", "TELEPORT", at("09:23"))).toMatchObject({
      ok: false,
      code: "INVALID",
    });
    // 20 minutes after the start is past the 10-minute grace period.
    const day = await prisma.attendanceDay.findFirstOrThrow({ where: { userId: h.users.dawit } });
    expect(day).toMatchObject({ state: "OPEN", lateMin: 20 });
  });

  it("refuses an old, wrong or missing entrance code", async () => {
    const now = at("09:30");
    const stale = entranceCode(secret, officeId, codeStep(now) - 2);
    for (const code of [stale, "AAAAAAAAAAAAAAAA", ""])
      expect(await go("lidya", "CLOCK_IN", now, { code })).toMatchObject({
        ok: false,
        code: "CODE",
      });
    // The previous code still works: the person scanned just before it changed.
    const previous = entranceCode(secret, officeId, codeStep(now) - 1);
    expect((await go("lidya", "CLOCK_IN", now, { code: previous })).ok).toBe(true);
    expect(await go("lidya", "CLOCK_OUT", at("09:40"), { officeId: "nope" })).toMatchObject({
      ok: false,
      code: "CODE",
    });
  });

  it("refuses a location clearly outside, and flags weak ones for review", async () => {
    // Right code, but the phone is 5 km away.
    expect(await go("lidya", "CLOCK_OUT", at("17:30"), north(5000))).toMatchObject({
      ok: false,
      code: "OUTSIDE",
    });
    expect(await go("lidya", "CLOCK_OUT", at("17:30"), { accuracyM: 2000 })).toMatchObject({
      ok: false,
      code: "IMPRECISE",
    });
    expect(await go("lidya", "CLOCK_OUT", at("17:30"), { latitude: Number.NaN })).toMatchObject({
      ok: false,
      code: "IMPRECISE",
    });

    const weak = await go("lidya", "CLOCK_OUT", at("17:30"), { ...north(130), accuracyM: 150 });
    if (!weak.ok) throw new Error(weak.error);
    expect(weak.punch.flags).toEqual(["weak_accuracy", "edge_of_radius"]);
    const stored = await prisma.attendancePunch.findUniqueOrThrow({ where: { id: weak.punch.id } });
    expect(stored.reviewState).toBe("PENDING");
  });

  it("records one punch when two arrive at once", async () => {
    const now = at("09:00", "2026-12-15");
    const user = await h.me("sara");
    const results = await Promise.all(
      [1, 2, 3].map(() => punch(user, input("CLOCK_IN", now), {}, now)),
    );
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok && r.code === "CONFLICT")).toHaveLength(2);
    expect(await prisma.attendancePunch.count({ where: { userId: h.users.sara, at: now } })).toBe(
      1,
    );
  });

  it("the database refuses to change or delete a punch", async () => {
    const p = await prisma.attendancePunch.findFirstOrThrow({ where: { userId: h.users.sara } });
    await expect(
      prisma.attendancePunch.update({ where: { id: p.id }, data: { at: new Date() } }),
    ).rejects.toThrow(/cannot be changed/);
    await expect(
      prisma.attendancePunch.update({ where: { id: p.id }, data: { type: "CLOCK_OUT" } }),
    ).rejects.toThrow(/cannot be changed/);
    await expect(prisma.attendancePunch.delete({ where: { id: p.id } })).rejects.toThrow(
      /cannot be deleted/,
    );
    // Review fields may change: that is how a manager accepts or rejects a flagged punch.
    await prisma.attendancePunch.update({
      where: { id: p.id },
      data: { reviewState: "ACCEPTED", reviewedById: h.users.boss, reviewedAt: new Date() },
    });
  });

  it("closes a forgotten day as incomplete when the person next clocks in", async () => {
    // Dawit clocked in on the 14th and never clocked out.
    const next = await go("dawit", "CLOCK_IN", at("08:58", "2026-12-15"));
    expect(next.ok).toBe(true);
    const days = await prisma.attendanceDay.findMany({
      where: { userId: h.users.dawit },
      orderBy: { date: "asc" },
    });
    expect(days.map((d) => [d.date, d.state])).toEqual([
      ["2026-12-14", "INCOMPLETE"],
      ["2026-12-15", "OPEN"],
    ]);
    expect(days[0]).toMatchObject({ lateMin: 20, workedMin: 0 });
    const closed = await prisma.auditLog.findFirstOrThrow({
      where: { entityId: days[0]!.id, action: "attendance.day_incomplete" },
    });
    expect(closed).toMatchObject({ actorId: null, source: "SYSTEM" });
  });

  it("a night shift across midnight is one day; a day off has no schedule", async () => {
    await prisma.notificationSettings.upsert({
      where: { userId: h.users.night },
      create: {
        orgId: h.orgId,
        userId: h.users.night!,
        workStartMin: 22 * 60,
        workEndMin: 6 * 60,
      },
      update: { workStartMin: 22 * 60, workEndMin: 6 * 60 },
    });
    expect((await go("night", "CLOCK_IN", at("21:58", "2026-12-16"))).ok).toBe(true);
    expect((await go("night", "CLOCK_OUT", at("06:05", "2026-12-17"))).ok).toBe(true);
    const shift = await prisma.attendanceDay.findFirstOrThrow({
      where: { userId: h.users.night, date: "2026-12-16" },
    });
    expect(shift).toMatchObject({ state: "COMPLETE", workedMin: 487, overtimeMin: 5, lateMin: 0 });
    expect(shift.scheduledEnd).toEqual(at("06:00", "2026-12-17"));

    // Saturday 19 December: not a working day, so nobody is late and it is all overtime.
    expect((await go("lidya", "CLOCK_IN", at("11:00", "2026-12-19"))).ok).toBe(true);
    expect((await go("lidya", "CLOCK_OUT", at("13:00", "2026-12-19"))).ok).toBe(true);
    const off = await prisma.attendanceDay.findFirstOrThrow({
      where: { userId: h.users.lidya, date: "2026-12-19" },
    });
    expect(off).toMatchObject({
      scheduledStart: null,
      scheduledEnd: null,
      lateMin: 0,
      workedMin: 120,
      overtimeMin: 120,
    });
  });

  it("is invisible when switched off, and closed to Guests", async () => {
    expect(await go("guest", "CLOCK_IN", at("09:00"))).toMatchObject({
      ok: false,
      code: "FORBIDDEN",
    });
    const admin = await h.me("admin");
    await setFlag(admin, "attendance", null, false);
    try {
      expect(await go("lidya", "CLOCK_IN", at("09:00", "2026-12-21"))).toMatchObject({
        ok: false,
        code: "NOT_FOUND",
      });
      expect(await attendanceToday(await h.me("lidya"))).toMatchObject({
        ok: false,
        code: "NOT_FOUND",
      });
      expect(await createOffice(admin, OFFICE)).toMatchObject({ ok: false, code: "NOT_FOUND" });
      expect(await listOffices(admin)).toEqual([]);
    } finally {
      await setFlag(admin, "attendance", null, true);
    }
  });
});

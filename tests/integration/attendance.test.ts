/**
 * SPEC.md §15 (WORKPLAN A1 to A4): offices, entrance screens, phones, punches, field
 * permits, corrections, the review list, the live board, jobs, notifications and the export.
 */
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
import {
  acceptAttendanceNotice,
  beginRegistration,
  decideDevice,
  finishRegistration,
  myDevices,
  phonesOf,
  pendingDevices,
  revokeDevice,
} from "@/server/attendance/devices";
import { attendanceBoard, attendanceRecord } from "@/server/attendance/board";
import {
  decideCorrection,
  listCorrections,
  requestCorrection,
} from "@/server/attendance/corrections";
import { attendanceExport } from "@/server/attendance/export";
import {
  runAbsences,
  runAttendanceClose,
  runClockInReminders,
  runPhotoRetention,
} from "@/server/attendance/jobs";
import { myAttendance } from "@/server/attendance/me";
import { site } from "@/server/attendance/passkey";
import { grantPermit, listPermits, revokePermit } from "@/server/attendance/permits";
import {
  earlierPhotos,
  flaggedPunches,
  reviewPunch,
  reviewQueue,
} from "@/server/attendance/review";
import {
  attendanceToday,
  beginPunch,
  punch,
  punchPhoto,
  type PunchInput,
} from "@/server/attendance/punch";
import { attendanceRules, saveAttendanceRules } from "@/server/attendance/rules";
import { attendanceAccess } from "@/server/attendance/scope";
import { setFlag } from "@/server/integrations/settings";
import { buildExport, requestExport } from "@/server/kpi/exports";
import { myDataExport } from "@/server/privacy";
import { jpeg, Phone } from "../support/phone";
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
      hana: { reportsTo: "boss", tz: TZ },
      abel: { tz: TZ },
      marta: { reportsTo: "boss", tz: TZ },
      yonas: { reportsTo: "boss", tz: TZ },
      kebede: { reportsTo: "boss", tz: TZ },
      tigist: { reportsTo: "boss", tz: TZ },
      selam: { reportsTo: "boss", tz: TZ },
      robel: { reportsTo: "boss", tz: TZ },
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

const META = { ip: "196.188.1.1", userAgent: "test" };
const newPhone = () => new Phone({ origin: site().origin });
const phones = new Map<string, Phone>();

/** Accept the notice and register a phone; it waits for approval. */
async function register(who: string, phone = newPhone()) {
  const user = await h.me(who);
  await acceptAttendanceNotice(user);
  const begun = await beginRegistration(user);
  if (!begun.ok) throw new Error(begun.error);
  const done = await finishRegistration(user, phone.register(begun.options), "Test phone", META);
  if (!done.ok) throw new Error(done.error);
  return { phone, deviceId: done.id };
}

/** The person's approved phone, registered and approved by the Admin on first use. */
async function phoneOf(who: string): Promise<Phone> {
  const known = phones.get(who);
  if (known) return known;
  const { phone, deviceId } = await register(who);
  const approved = await decideDevice(await h.me("admin"), deviceId, true);
  if (!approved.ok) throw new Error(approved.error);
  phones.set(who, phone);
  return phone;
}

/** A punch as the phone sends it: the code on the screen at that moment, a good reading. */
const input = (type: string, now: Date, over: Partial<PunchInput> = {}): PunchInput => ({
  type,
  officeId,
  code: entranceCode(secret, officeId, codeStep(now)),
  ...north(20),
  accuracyM: 12,
  assertion: null,
  photo: jpeg(),
  ...over,
});

/** The phone's answer to a fresh challenge, or null if the person may not punch at all. */
async function proof(who: string, now: Date, phone?: Phone) {
  const begun = await beginPunch(await h.me(who), now);
  return begun.ok ? (phone ?? (await phoneOf(who))).assert(begun.options) : null;
}

/** A complete punch: approved phone, fingerprint, photo, entrance code, location. */
async function go(who: string, type: string, now: Date, over: Partial<PunchInput> = {}) {
  if (who !== "guest") await phoneOf(who);
  const assertion = await proof(who, now);
  return punch(await h.me(who), input(type, now, { assertion, ...over }), META, now);
}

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

describe("rules (§15.5)", () => {
  it("only Admins see and change them, within limits, and every change is audited", async () => {
    const admin = await h.me("admin");
    expect(await attendanceRules(await h.me("boss"))).toBeNull();
    const before = (await attendanceRules(admin))!;
    expect(await saveAttendanceRules(await h.me("boss"), before)).toMatchObject({
      ok: false,
      code: "FORBIDDEN",
    });
    for (const bad of [
      { graceMin: -1 },
      { graceMin: 2.5 },
      { graceMin: Number.NaN },
      { lunchMaxMin: 5 },
      { accuracyM: 5_000 },
      { autoCloseMin: 0 },
      { photoDays: 0 },
    ])
      expect(await saveAttendanceRules(admin, { ...before, ...bad })).toMatchObject({
        code: "INVALID",
      });
    expect(await attendanceRules(admin)).toEqual(before);

    expect((await saveAttendanceRules(admin, { ...before, graceMin: 17 })).ok).toBe(true);
    expect(await attendanceRules(admin)).toEqual({ ...before, graceMin: 17 });
    const log = await prisma.auditLog.findFirstOrThrow({
      where: { orgId: admin.orgId, action: "attendance.rules" },
    });
    expect(log.changes).toMatchObject({ from: before, to: { graceMin: 17 } });
    expect((await saveAttendanceRules(admin, before)).ok).toBe(true);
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
      deviceId: (await myDevices(await h.me("sara")))[0]!.id,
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

  it("records one punch when the same request arrives three times at once", async () => {
    const now = at("09:00", "2026-12-15");
    const user = await h.me("sara");
    // A double tap sends the same answer again: the challenge is used up by the first.
    const assertion = await proof("sara", now);
    const results = await Promise.all(
      [1, 2, 3].map(() => punch(user, input("CLOCK_IN", now, { assertion }), {}, now)),
    );
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok && r.code === "IDENTITY")).toHaveLength(2);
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

describe("proving the person (§15.3)", () => {
  const day = "2026-12-22";

  it("needs the notice, then an approved phone", async () => {
    const hana = await h.me("hana");
    expect(await beginPunch(hana, at("08:50", day))).toMatchObject({ ok: false, code: "NOTICE" });
    expect(await beginRegistration(hana)).toMatchObject({ ok: false, code: "NOTICE" });
    expect(
      await punch(hana, input("CLOCK_IN", at("08:50", day)), META, at("08:50", day)),
    ).toMatchObject({ ok: false, code: "NOTICE" });

    expect((await acceptAttendanceNotice(hana, META)).ok).toBe(true);
    expect(
      await prisma.auditLog.count({
        where: { actorId: h.users.hana, action: "attendance.notice_accept" },
      }),
    ).toBe(1);
    // Accepting twice changes nothing.
    await acceptAttendanceNotice(hana, META);
    expect(
      await prisma.auditLog.count({
        where: { actorId: h.users.hana, action: "attendance.notice_accept" },
      }),
    ).toBe(1);

    expect(await beginPunch(hana, at("08:50", day))).toMatchObject({ ok: false, code: "IDENTITY" });
    expect(
      await punch(hana, input("CLOCK_IN", at("08:50", day)), META, at("08:50", day)),
    ).toMatchObject({ ok: false, code: "IDENTITY" });
  });

  it("a registered phone waits for the manager; nobody approves their own or a stranger's", async () => {
    const { phone, deviceId } = await register("hana");
    const stored = await prisma.attendanceDevice.findUniqueOrThrow({ where: { id: deviceId } });
    expect(stored).toMatchObject({ state: "PENDING", userId: h.users.hana, label: "Test phone" });

    // Still pending: no punch.
    expect(await beginPunch(await h.me("hana"), at("08:55", day))).toMatchObject({
      ok: false,
      code: "IDENTITY",
    });

    expect(await decideDevice(await h.me("hana"), deviceId, true)).toMatchObject({
      ok: false,
      code: "FORBIDDEN",
    });
    // Abel is neither her manager nor an Admin: the phone does not exist for him.
    expect(await decideDevice(await h.me("abel"), deviceId, true)).toMatchObject({
      ok: false,
      code: "NOT_FOUND",
    });
    expect(await pendingDevices(await h.me("abel"))).toEqual([]);
    const waiting = await pendingDevices(await h.me("boss"));
    expect(waiting.map((d) => [d.id, d.person])).toEqual([[deviceId, "Hana"]]);
    expect((await pendingDevices(await h.me("admin"))).map((d) => d.id)).toContain(deviceId);

    expect((await decideDevice(await h.me("boss"), deviceId, true)).ok).toBe(true);
    expect(await decideDevice(await h.me("boss"), deviceId, true)).toMatchObject({
      ok: false,
      code: "CONFLICT",
    });
    phones.set("hana", phone);
    expect(await myDevices(await h.me("hana"))).toMatchObject([{ id: deviceId, state: "ACTIVE" }]);
    const log = await prisma.auditLog.findFirstOrThrow({
      where: { entityId: deviceId, action: "attendance.device_approve" },
    });
    expect(log.actorId).toBe(h.users.boss);
  });

  it("refuses a punch without a real photo", async () => {
    const now = at("08:58", day);
    for (const photo of [
      "",
      "not a photo",
      Buffer.alloc(5000, 1).toString("base64"),
      jpeg(400_000),
    ])
      expect(await go("hana", "CLOCK_IN", now, { photo })).toMatchObject({
        ok: false,
        code: "PHOTO",
      });
  });

  it("refuses another phone's answer, a missing answer and a replayed answer", async () => {
    const now = at("09:00", day);
    const hana = await h.me("hana");

    // A colleague who knows the password, on their own phone.
    const stranger = await proof("hana", now, newPhone());
    expect(
      await punch(hana, input("CLOCK_IN", now, { assertion: stranger }), META, now),
    ).toMatchObject({ ok: false, code: "IDENTITY" });
    // No challenge was asked for.
    expect(await punch(hana, input("CLOCK_IN", now), META, now)).toMatchObject({
      ok: false,
      code: "IDENTITY",
    });

    const assertion = await proof("hana", now);
    const first = await punch(hana, input("CLOCK_IN", now, { assertion }), META, now);
    expect(first.ok).toBe(true);
    // The same answer again, for the next punch.
    const later = at("12:00", day);
    expect(await punch(hana, input("LUNCH_OUT", later, { assertion }), META, later)).toMatchObject({
      ok: false,
      code: "IDENTITY",
    });
    // An answer to a challenge that has since expired.
    const old = await proof("hana", later);
    const tooLate = new Date(later.getTime() + 3 * 60_000);
    expect(
      await punch(hana, input("LUNCH_OUT", tooLate, { assertion: old }), META, tooLate),
    ).toMatchObject({ ok: false, code: "IDENTITY" });
  });

  it("stores the photo for the person, their manager and Admins only, until it expires", async () => {
    const p = await prisma.attendancePunch.findFirstOrThrow({
      where: { userId: h.users.hana, type: "CLOCK_IN" },
    });
    const now = at("10:00", day);
    const mine = await punchPhoto(await h.me("hana"), p.id, now);
    expect(mine?.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
    expect(await punchPhoto(await h.me("boss"), p.id, now)).not.toBeNull();
    expect(await punchPhoto(await h.me("admin"), p.id, now)).not.toBeNull();
    expect(await punchPhoto(await h.me("abel"), p.id, now)).toBeNull();
    expect(await punchPhoto(await h.me("guest"), p.id, now)).toBeNull();

    // Looking at someone else's photo is audited; looking at your own is not.
    const views = await prisma.auditLog.findMany({
      where: { entityId: p.id, action: "attendance.photo_view" },
    });
    expect(views.map((v) => v.actorId).sort()).toEqual([h.users.boss, h.users.admin].sort());

    // 90 days later the photo is gone for everyone; the punch remains.
    const after = new Date(at("09:00", day).getTime() + 91 * 86_400_000);
    expect(await punchPhoto(await h.me("hana"), p.id, after)).toBeNull();
  });

  it("a replacement phone works only once approved, and then the old one stops", async () => {
    const oldPhone = phones.get("hana")!;
    const { phone: newer, deviceId } = await register("hana");

    // Waiting for approval: the old phone still works, the new one does not.
    const t1 = at("12:30", day);
    const early = await proof("hana", t1, newer);
    expect(
      await punch(await h.me("hana"), input("LUNCH_OUT", t1, { assertion: early }), META, t1),
    ).toMatchObject({ ok: false, code: "IDENTITY" });
    expect((await go("hana", "LUNCH_OUT", t1)).ok).toBe(true);

    expect((await decideDevice(await h.me("admin"), deviceId, true)).ok).toBe(true);
    const states = await prisma.attendanceDevice.findMany({
      where: { userId: h.users.hana },
      orderBy: { createdAt: "asc" },
    });
    expect(states.map((d) => d.state)).toEqual(["REVOKED", "ACTIVE"]);

    const t2 = at("13:20", day);
    const stale = await proof("hana", t2, oldPhone);
    expect(
      await punch(await h.me("hana"), input("LUNCH_IN", t2, { assertion: stale }), META, t2),
    ).toMatchObject({ ok: false, code: "IDENTITY" });
    phones.set("hana", newer);
    expect((await go("hana", "LUNCH_IN", t2)).ok).toBe(true);

    // The person can remove their own phone; then nothing can punch.
    expect((await revokeDevice(await h.me("hana"), deviceId)).ok).toBe(true);
    expect(await beginPunch(await h.me("hana"), at("17:30", day))).toMatchObject({
      ok: false,
      code: "IDENTITY",
    });
  });
});

describe("field work (§15.4)", () => {
  const d1 = "2026-12-21";
  const far = north(8000);

  it("needs a permit from the manager or an Admin, never from the person", async () => {
    expect(await go("marta", "CLOCK_IN", at("09:00", d1), { field: true, ...far })).toMatchObject({
      ok: false,
      code: "FORBIDDEN",
    });
    const range = { userId: h.users.marta!, startDate: d1, endDate: "2026-12-22" };
    const now = at("08:00", d1);
    expect(
      await grantPermit(await h.me("marta"), { ...range, reason: "Client visit" }, now),
    ).toMatchObject({ ok: false, code: "FORBIDDEN" });
    expect(
      await grantPermit(await h.me("abel"), { ...range, reason: "Client visit" }, now),
    ).toMatchObject({ ok: false, code: "NOT_FOUND" });
    const boss = await h.me("boss");
    expect(await grantPermit(boss, { ...range, reason: " " }, now)).toMatchObject({
      code: "INVALID",
    });
    expect(
      await grantPermit(boss, { ...range, endDate: "2027-02-10", reason: "Client visit" }, now),
    ).toMatchObject({ code: "INVALID" });
    expect(
      await grantPermit(boss, { ...range, endDate: "2026-12-20", reason: "Client visit" }, now),
    ).toMatchObject({ code: "INVALID" });
    expect(
      await grantPermit(
        boss,
        { userId: h.users.marta!, startDate: "2026-12-01", endDate: "2026-12-02", reason: "Past" },
        now,
      ),
    ).toMatchObject({ code: "INVALID" });
    expect((await grantPermit(boss, { ...range, reason: "Client visit in Adama" }, now)).ok).toBe(
      true,
    );
    expect((await listPermits(boss, now)).team.map((t) => t.person)).toHaveLength(1);
    expect((await listPermits(await h.me("marta"), now)).mine).toHaveLength(1);
    expect((await listPermits(await h.me("sara"), now)).team).toHaveLength(0);
  });

  it("lets the person punch far from the office, still with passkey and photo", async () => {
    const t = at("09:02", d1);
    // No fingerprint, no punch: the permit only stands in for the place.
    expect(
      await punch(await h.me("marta"), input("CLOCK_IN", t, { field: true, ...far }), META, t),
    ).toMatchObject({ ok: false, code: "IDENTITY" });
    expect(await go("marta", "CLOCK_IN", t, { field: true, ...far, photo: "" })).toMatchObject({
      ok: false,
      code: "PHOTO",
    });
    // Without asking for field mode the office rules apply as ever.
    expect(await go("marta", "CLOCK_IN", t, far)).toMatchObject({ ok: false, code: "OUTSIDE" });

    const done = await go("marta", "CLOCK_IN", t, { field: true, ...far, code: "none" });
    if (!done.ok) throw new Error(done.error);
    const stored = await prisma.attendancePunch.findUniqueOrThrow({ where: { id: done.punch.id } });
    expect(stored).toMatchObject({ source: "FIELD", officeId: null, distanceM: null });
    expect(stored.latitude).toBeCloseTo(far.latitude, 5);
    expect(await prisma.attendancePhoto.count({ where: { punchId: stored.id } })).toBe(1);

    const board = await attendanceBoard(await h.me("boss"), at("10:00", d1));
    if (!board.ok) throw new Error(board.error);
    expect(board.people.find((p) => p.userId === h.users.marta)).toMatchObject({
      status: "in",
      field: true,
    });
  });

  it("stops when the permit is ended, by someone other than the person", async () => {
    const permit = await prisma.fieldPermit.findFirstOrThrow({ where: { userId: h.users.marta } });
    const now = at("11:00", d1);
    expect(await revokePermit(await h.me("marta"), permit.id, now)).toMatchObject({
      code: "NOT_FOUND",
    });
    expect(await revokePermit(await h.me("abel"), permit.id, now)).toMatchObject({
      code: "NOT_FOUND",
    });
    expect((await revokePermit(await h.me("boss"), permit.id, now)).ok).toBe(true);
    expect(await revokePermit(await h.me("boss"), permit.id, now)).toMatchObject({
      code: "CONFLICT",
    });
    expect(await go("marta", "LUNCH_OUT", at("12:30", d1), { field: true, ...far })).toMatchObject({
      ok: false,
      code: "FORBIDDEN",
    });
    const audit = await prisma.auditLog.findMany({
      where: { entityId: permit.id },
      orderBy: { createdAt: "asc" },
    });
    expect(audit.map((a) => a.action)).toEqual([
      "attendance.permit_grant",
      "attendance.permit_revoke",
    ]);
  });
});

describe("corrections (§15.6)", () => {
  const d1 = "2026-12-21";
  const d2 = "2026-12-22";
  const ask = (over: object = {}) => ({
    date: d1,
    type: "CLOCK_OUT",
    at: at("17:35", d1).toISOString(),
    reason: "Forgot to clock out",
    ...over,
  });
  const dayOf = (who: string) =>
    prisma.attendanceDay.findUniqueOrThrow({
      where: { userId_date: { userId: h.users[who]!, date: d1 } },
      include: { punches: { orderBy: { createdAt: "asc" } } },
    });

  it("a person asks, with a real time on that day and a reason", async () => {
    expect((await go("yonas", "CLOCK_IN", at("08:55", d1))).ok).toBe(true);
    const yonas = await h.me("yonas");
    const now = at("09:00", d2);
    expect(await requestCorrection(yonas, ask({ reason: "x" }), now)).toMatchObject({
      code: "INVALID",
    });
    expect(await requestCorrection(yonas, ask({ type: "NAP" }), now)).toMatchObject({
      code: "INVALID",
    });
    expect(
      await requestCorrection(yonas, ask({ at: at("17:35", "2026-12-24").toISOString() }), now),
    ).toMatchObject({ code: "INVALID" });
    expect(
      await requestCorrection(yonas, ask({ at: at("17:35", "2026-12-18").toISOString() }), now),
    ).toMatchObject({ code: "INVALID" });
    expect(await requestCorrection(yonas, ask({ date: "2026-13-40" }), now)).toMatchObject({
      code: "INVALID",
    });
    expect(
      await requestCorrection(
        yonas,
        ask({ date: "2026-09-01", at: at("17:35", "2026-09-01").toISOString() }),
        now,
      ),
    ).toMatchObject({ code: "INVALID" });

    expect(await requestCorrection(yonas, ask(), now)).toMatchObject({
      ok: true,
      state: "PENDING",
    });
    expect(await requestCorrection(yonas, ask(), now)).toMatchObject({ code: "CONFLICT" });
    // Asking changes nothing yet.
    expect((await dayOf("yonas")).punches).toHaveLength(1);
    expect((await listCorrections(yonas)).mine).toHaveLength(1);
    expect((await listCorrections(yonas)).toDecide).toHaveLength(0);
  });

  it("the reporting manager or an Admin decides, never the person or a stranger", async () => {
    const row = await prisma.attendanceCorrection.findFirstOrThrow({
      where: { userId: h.users.yonas },
    });
    const now = at("09:30", d2);
    expect(await decideCorrection(await h.me("yonas"), row.id, true, null, now)).toMatchObject({
      code: "FORBIDDEN",
    });
    expect(await decideCorrection(await h.me("abel"), row.id, true, null, now)).toMatchObject({
      code: "NOT_FOUND",
    });
    expect(await decideCorrection(await h.me("sara"), row.id, true, null, now)).toMatchObject({
      code: "NOT_FOUND",
    });
    const boss = await h.me("boss");
    expect(await decideCorrection(boss, row.id, false, null, now)).toMatchObject({
      code: "INVALID",
    });
    expect((await listCorrections(boss)).toDecide.map((c) => c.id)).toContain(row.id);
    expect((await reviewQueue(boss)).corrections.map((c) => c.id)).toContain(row.id);
    expect((await reviewQueue(await h.me("sara"))).corrections).toHaveLength(0);

    expect((await decideCorrection(boss, row.id, true, null, now)).ok).toBe(true);
    expect(await decideCorrection(boss, row.id, true, null, now)).toMatchObject({
      code: "CONFLICT",
    });
    const day = await dayOf("yonas");
    expect(day).toMatchObject({ state: "COMPLETE", workedMin: 520, lateMin: 0 });
    expect(day.punches[1]).toMatchObject({
      type: "CLOCK_OUT",
      source: "CORRECTION",
      createdById: h.users.boss,
      at: at("17:35", d1),
    });
    const done = await prisma.attendanceCorrection.findUniqueOrThrow({ where: { id: row.id } });
    expect(done).toMatchObject({ state: "APPROVED", punchId: day.punches[1]!.id });
  });

  it("a manager records a punch for a report; the old punch is kept and replaced", async () => {
    const boss = await h.me("boss");
    const now = at("10:00", d2);
    const fix = { userId: h.users.yonas!, date: d1, reason: "Guard's book says 09:40" };
    // After the clock out: does not fit, and leaves nothing behind.
    expect(
      await requestCorrection(
        boss,
        { ...fix, type: "LUNCH_OUT", at: at("18:00", d1).toISOString() },
        now,
      ),
    ).toMatchObject({ ok: false, code: "INVALID" });
    expect(await prisma.attendanceCorrection.count({ where: { userId: h.users.yonas } })).toBe(1);
    expect(
      await requestCorrection(
        await h.me("sara"),
        { ...fix, type: "CLOCK_IN", at: at("09:40", d1).toISOString() },
        now,
      ),
    ).toMatchObject({ ok: false, code: "NOT_FOUND" });

    expect(
      await requestCorrection(
        boss,
        { ...fix, type: "CLOCK_IN", at: at("09:40", d1).toISOString() },
        now,
      ),
    ).toMatchObject({ ok: true, state: "APPROVED" });
    const day = await dayOf("yonas");
    expect(day).toMatchObject({ state: "COMPLETE", workedMin: 475, lateMin: 40 });
    const ins = day.punches.filter((p) => p.type === "CLOCK_IN");
    expect(ins).toHaveLength(2);
    expect(ins[0]).toMatchObject({
      source: "PHONE",
      at: at("08:55", d1),
      supersededById: ins[1]!.id,
    });
    expect(ins[1]).toMatchObject({ source: "CORRECTION", supersededById: null });

    const audit = await prisma.auditLog.findMany({
      where: { action: { startsWith: "attendance.correction" }, actorId: h.users.boss },
    });
    expect(audit.map((a) => a.action).sort()).toEqual([
      "attendance.correction_approve",
      "attendance.correction_record",
    ]);
  });

  it("a day with no punches at all can be recorded, and a rejection needs a reason", async () => {
    const boss = await h.me("boss");
    const now = at("10:30", d2);
    const fix = { userId: h.users.kebede!, date: d1, reason: "Phone was stolen" };
    expect(
      (
        await requestCorrection(
          boss,
          { ...fix, type: "CLOCK_IN", at: at("09:00", d1).toISOString() },
          now,
        )
      ).ok,
    ).toBe(true);
    expect(await dayOf("kebede")).toMatchObject({ state: "INCOMPLETE", workedMin: 0 });
    expect(
      (
        await requestCorrection(
          boss,
          { ...fix, type: "CLOCK_OUT", at: at("17:30", d1).toISOString() },
          now,
        )
      ).ok,
    ).toBe(true);
    const day = await dayOf("kebede");
    expect(day).toMatchObject({ state: "COMPLETE", workedMin: 510 });
    expect(day.scheduledStart).toEqual(at("09:00", d1));

    const kebede = await h.me("kebede");
    const asked = await requestCorrection(
      kebede,
      ask({ type: "LUNCH_OUT", at: at("12:00", d1).toISOString(), reason: "Went for lunch" }),
      now,
    );
    if (!asked.ok) throw new Error(asked.error);
    expect(
      (await decideCorrection(boss, asked.id, false, "Lunch needs both punches", now)).ok,
    ).toBe(true);
    expect((await listCorrections(kebede)).mine[0]).toMatchObject({
      state: "REJECTED",
      comment: "Lunch needs both punches",
    });
    expect((await dayOf("kebede")).punches).toHaveLength(2);
  });
});

describe("review list and board (§15.6, §15.7)", () => {
  const d1 = "2026-12-21";
  let flagged: string;

  it("shows a flagged punch to the manager and Admins only", async () => {
    const weak = await go("tigist", "CLOCK_IN", at("09:00", d1), {
      ...north(130),
      accuracyM: 150,
    });
    if (!weak.ok) throw new Error(weak.error);
    flagged = weak.punch.id;
    expect((await go("tigist", "CLOCK_OUT", at("17:30", d1))).ok).toBe(true);

    const now = at("18:00", d1);
    const mine = (await flaggedPunches(await h.me("boss"), now)).find((p) => p.id === flagged);
    expect(mine).toMatchObject({
      userId: h.users.tigist,
      date: d1,
      hasPhoto: true,
      flags: ["weak_accuracy", "edge_of_radius"],
    });
    expect((await reviewQueue(await h.me("admin"), now)).punches.map((p) => p.id)).toContain(
      flagged,
    );
    expect(await flaggedPunches(await h.me("sara"), now)).toHaveLength(0);
    expect(await flaggedPunches(await h.me("tigist"), now)).toHaveLength(0);
    expect(await flaggedPunches(await h.me("guest"), now)).toHaveLength(0);
  });

  it("a rejected punch stops counting until a correction replaces it", async () => {
    const now = at("18:10", d1);
    expect(await reviewPunch(await h.me("tigist"), flagged, true, now)).toMatchObject({
      code: "FORBIDDEN",
    });
    expect(await reviewPunch(await h.me("abel"), flagged, true, now)).toMatchObject({
      code: "NOT_FOUND",
    });
    const boss = await h.me("boss");
    expect((await reviewPunch(boss, flagged, false, now)).ok).toBe(true);
    expect(await reviewPunch(boss, flagged, true, now)).toMatchObject({ code: "CONFLICT" });
    const where = { userId_date: { userId: h.users.tigist!, date: d1 } };
    expect(await prisma.attendanceDay.findUniqueOrThrow({ where })).toMatchObject({
      state: "INCOMPLETE",
      workedMin: 0,
    });
    expect((await flaggedPunches(boss, now)).map((p) => p.id)).not.toContain(flagged);

    expect(
      await requestCorrection(
        boss,
        {
          userId: h.users.tigist!,
          date: d1,
          type: "CLOCK_IN",
          at: at("09:05", d1).toISOString(),
          reason: "Seen arriving at 09:05",
        },
        now,
      ),
    ).toMatchObject({ ok: true });
    expect(await prisma.attendanceDay.findUniqueOrThrow({ where })).toMatchObject({
      state: "COMPLETE",
      workedMin: 505,
    });
    expect(
      await prisma.attendancePunch.findUniqueOrThrow({ where: { id: flagged } }),
    ).toMatchObject({ reviewState: "REJECTED", reviewedById: h.users.boss });
  });

  it("an accepted punch counts as it is", async () => {
    const pending = await prisma.attendancePunch.findFirstOrThrow({
      where: { userId: h.users.lidya, reviewState: "PENDING" },
    });
    // Lidya has no reporting manager, so an Admin reviews.
    expect(await reviewPunch(await h.me("boss"), pending.id, true)).toMatchObject({
      code: "NOT_FOUND",
    });
    expect((await reviewPunch(await h.me("admin"), pending.id, true)).ok).toBe(true);
    expect(
      await prisma.attendancePunch.findUniqueOrThrow({ where: { id: pending.id } }),
    ).toMatchObject({ reviewState: "ACCEPTED", reviewedById: h.users.admin });
  });

  it("the monthly record is for the person, their manager and Admins", async () => {
    const own = await attendanceRecord(await h.me("tigist"), h.users.tigist!, "2026-12");
    if (!own.ok) throw new Error(own.error);
    expect(own.days.map((d) => d.date)).toEqual([d1]);
    expect(own.days[0]!.punches.map((p) => [p.type, p.source])).toEqual([
      ["CLOCK_IN", "CORRECTION"],
      ["CLOCK_OUT", "PHONE"],
    ]);
    expect((await attendanceRecord(await h.me("boss"), h.users.tigist!, "2026-12")).ok).toBe(true);
    expect((await attendanceRecord(await h.me("admin"), h.users.tigist!, "2026-12")).ok).toBe(true);
    expect(await attendanceRecord(await h.me("sara"), h.users.tigist!, "2026-12")).toMatchObject({
      code: "NOT_FOUND",
    });
    expect(await attendanceRecord(await h.me("tigist"), h.users.tigist!, "2026-14")).toMatchObject({
      code: "INVALID",
    });
    const empty = await attendanceRecord(await h.me("tigist"), h.users.tigist!, "2026-11");
    expect(empty).toMatchObject({ ok: true, days: [] });
  });

  it("the board follows the working day for people who have not punched", async () => {
    const boss = await h.me("boss");
    const row = async (who: string, now: Date) => {
      const board = await attendanceBoard(boss, now);
      if (!board.ok) throw new Error(board.error);
      return board.people.find((p) => p.userId === h.users[who]);
    };
    // Wednesday 23 December: Kebede has no punch that day.
    expect(await row("kebede", at("08:20", "2026-12-23"))).toMatchObject({ status: "expected" });
    expect(await row("kebede", at("09:05", "2026-12-23"))).toMatchObject({ status: "expected" });
    expect(await row("kebede", at("09:30", "2026-12-23"))).toMatchObject({ status: "late" });
    expect(await row("kebede", at("19:00", "2026-12-23"))).toMatchObject({ status: "absent" });
    expect(await row("kebede", at("10:00", "2026-12-26"))).toMatchObject({ status: "off" });
    // On the 21st he was recorded in and out by his manager.
    expect(await row("kebede", at("18:00", d1))).toMatchObject({ status: "out", field: false });
    // A manager sees direct reports only; an Admin sees everyone but Guests.
    expect(await row("lidya", at("10:00", d1))).toBeUndefined();
    const all = await attendanceBoard(await h.me("admin"), at("10:00", d1));
    if (!all.ok) throw new Error(all.error);
    const ids = all.people.map((p) => p.userId);
    expect(ids).toEqual(expect.arrayContaining([h.users.lidya, h.users.admin, h.users.boss]));
    expect(ids).not.toContain(h.users.guest);
    expect(await attendanceBoard(await h.me("abel"), at("10:00", d1))).toMatchObject({
      ok: true,
      people: [],
    });
    expect(await attendanceBoard(await h.me("guest"), at("10:00", d1))).toMatchObject({
      ok: false,
      code: "FORBIDDEN",
    });
  });
});

describe("a person's own screens (§15.7, §15.9)", () => {
  it("shows today, the phone and whether a permit covers the day", async () => {
    const now = at("10:00", "2027-03-02");
    const before = await myAttendance(await h.me("abel"), now);
    expect(before).toMatchObject({
      ok: true,
      me: { noticeAccepted: false, active: null, pending: null, fieldToday: false, photoDays: 90 },
    });
    await register("abel");
    expect(await myAttendance(await h.me("abel"), now)).toMatchObject({
      me: { noticeAccepted: true, active: null, pending: { label: "Test phone" } },
    });
    const permit = await grantPermit(
      await h.me("admin"),
      {
        userId: h.users.abel!,
        startDate: "2027-03-02",
        endDate: "2027-03-02",
        reason: "Site visit",
      },
      now,
    );
    expect(permit.ok).toBe(true);
    expect(await myAttendance(await h.me("abel"), now)).toMatchObject({ me: { fieldToday: true } });
    expect(await myAttendance(await h.me("abel"), at("10:00", "2027-03-03"))).toMatchObject({
      me: { fieldToday: false },
    });
    expect(await myAttendance(await h.me("guest"), now)).toMatchObject({ code: "FORBIDDEN" });
  });

  it("managers see a report's phones and earlier photos; nobody else does", async () => {
    const boss = await h.me("boss");
    expect((await phonesOf(boss, h.users.sara!)).length).toBeGreaterThan(0);
    expect(await phonesOf(await h.me("lidya"), h.users.sara!)).toEqual([]);

    // Two punches with photos far in the future, so neither has expired.
    const first = await go("kebede", "CLOCK_IN", at("09:00", "2027-03-04"));
    const second = await go("kebede", "CLOCK_OUT", at("17:30", "2027-03-04"));
    if (!first.ok || !second.ok) throw new Error("punch refused");
    const now = at("18:00", "2027-03-04");
    const seen = await earlierPhotos(boss, second.punch.id, now);
    if (!seen.ok) throw new Error(seen.error);
    expect(seen.photos[0]).toMatchObject({ punchId: first.punch.id });
    expect(seen.photos.length).toBeLessThanOrEqual(3);
    expect(seen.photos.map((p) => p.punchId)).not.toContain(second.punch.id);
    expect(await earlierPhotos(await h.me("lidya"), second.punch.id, now)).toMatchObject({
      code: "NOT_FOUND",
    });
    expect(await earlierPhotos(boss, "nope", now)).toMatchObject({ code: "NOT_FOUND" });
  });

  it("menus follow the role: Guests nothing, managers the team", async () => {
    expect(await attendanceAccess(await h.me("guest"))).toEqual({ on: false, manages: false });
    expect(await attendanceAccess(await h.me("abel"))).toEqual({ on: true, manages: false });
    expect(await attendanceAccess(await h.me("boss"))).toEqual({ on: true, manages: true });
    expect(await attendanceAccess(await h.me("admin"))).toEqual({ on: true, manages: true });
  });

  it("“Download my data” holds the person's punches and places, and nobody else's", async () => {
    const data = await myDataExport(await h.me("sara"));
    const punches = data.attendance.days.flatMap((d) => d.punches);
    expect(punches.length).toBeGreaterThan(0);
    expect(punches.some((p) => p.latitude !== null)).toBe(true);
    const mine = await prisma.attendancePunch.count({ where: { userId: h.users.sara } });
    expect(punches).toHaveLength(mine);
    expect(data.attendance.phones.length).toBeGreaterThan(0);
  });
});

describe("jobs, notifications and the export (§15.5, §15.7, §15.8)", () => {
  const mon = "2027-01-04";
  const tue = "2027-01-05";
  const person = (who: string) => prisma.user.findUniqueOrThrow({ where: { id: h.users[who]! } });
  /** Notifications queued in this organisation, of one kind, for one person. */
  const queued = async (kind: string, who: string) => {
    const rows = await prisma.outbox.findMany({ where: { orgId: h.orgId, topic: "notify" } });
    return rows
      .map((r) => r.payload as { kind: string; recipients: string[]; title: string })
      .filter((p) => p.kind === kind && p.recipients.includes(h.users[who]!));
  };

  it("reminds a person once, after the grace period, on a working day with no clock in", async () => {
    await phoneOf("selam");
    await phoneOf("robel");
    await runClockInReminders(at("09:05", mon), prisma, h.orgId);
    expect((await person("selam")).attendanceRemindedOn).toBeNull();

    expect(await runClockInReminders(at("09:20", mon), prisma, h.orgId)).toBeGreaterThanOrEqual(2);
    expect((await person("selam")).attendanceRemindedOn).toBe(mon);
    expect((await person("robel")).attendanceRemindedOn).toBe(mon);
    await runClockInReminders(at("09:25", mon), prisma, h.orgId);
    expect(await queued("clock_in_reminder", "selam")).toHaveLength(1);
    // Hana removed her phone, the Guest has no attendance: neither is chased.
    expect((await person("hana")).attendanceRemindedOn).toBeNull();
    expect((await person("guest")).attendanceRemindedOn).toBeNull();

    // Tuesday: Selam is in the field with a permit, Robel's Monday is still open.
    expect((await go("robel", "CLOCK_IN", at("09:30", mon))).ok).toBe(true);
    expect(
      (
        await grantPermit(
          await h.me("boss"),
          { userId: h.users.selam!, startDate: tue, endDate: tue, reason: "Site visit" },
          at("08:00", tue),
        )
      ).ok,
    ).toBe(true);
    await runClockInReminders(at("09:20", tue), prisma, h.orgId);
    expect((await person("selam")).attendanceRemindedOn).toBe(mon);
    expect((await person("robel")).attendanceRemindedOn).toBe(mon);
    // Saturday is nobody's working day.
    await runClockInReminders(at("09:20", "2027-01-09"), prisma, h.orgId);
    expect((await person("selam")).attendanceRemindedOn).toBe(mon);
  });

  it("closes a forgotten day once and tells the person", async () => {
    const where = { userId_date: { userId: h.users.robel!, date: mon } };
    await runAttendanceClose(at("23:00", mon), prisma, h.orgId);
    expect((await prisma.attendanceDay.findUniqueOrThrow({ where })).state).toBe("OPEN");
    expect(await runAttendanceClose(at("23:45", mon), prisma, h.orgId)).toBeGreaterThanOrEqual(1);
    expect(await prisma.attendanceDay.findUniqueOrThrow({ where })).toMatchObject({
      state: "INCOMPLETE",
      lateMin: 30,
    });
    expect(await runAttendanceClose(at("23:50", mon), prisma, h.orgId)).toBe(0);
    expect(await queued("clock_out_missing", "robel")).toHaveLength(1);
  });

  it("marks a working day with no punch and no permit as absent, once", async () => {
    // Absences are not counted before a person joined; these people joined long ago.
    await prisma.user.updateMany({
      where: { orgId: h.orgId },
      data: { createdAt: new Date("2026-01-01T00:00:00Z") },
    });
    await runAbsences(at("20:00", mon), prisma, h.orgId);
    const days = () =>
      prisma.attendanceDay.findMany({
        where: { userId: h.users.selam, date: { startsWith: "2027-01" } },
        orderBy: { date: "asc" },
      });
    // Too early: the day could still be clocked into.
    expect((await days()).map((d) => d.date)).not.toContain(mon);

    await runAbsences(at("23:45", mon), prisma, h.orgId);
    const first = await days();
    const monday = first.find((d) => d.date === mon)!;
    expect(monday).toMatchObject({ state: "ABSENT", scheduledStart: at("09:00", mon) });
    // The weekend before is not a working day.
    expect(first.map((d) => d.date)).not.toContain("2027-01-03");
    await runAbsences(at("23:50", mon), prisma, h.orgId);
    expect(await days()).toHaveLength(first.length);
    const log = await prisma.auditLog.findFirstOrThrow({
      where: { entityId: monday.id, action: "attendance.absent" },
    });
    expect(log).toMatchObject({ actorId: null, source: "SYSTEM" });

    const board = await attendanceBoard(await h.me("boss"), at("23:55", mon));
    if (!board.ok) throw new Error(board.error);
    expect(board.people.find((p) => p.userId === h.users.selam)).toMatchObject({
      status: "absent",
    });

    // Tuesday is covered by the field permit; Robel punched on Monday; Hana has no phone.
    await runAbsences(at("23:45", tue), prisma, h.orgId);
    expect((await days()).map((d) => d.date)).not.toContain(tue);
    expect(
      await prisma.attendanceDay.count({
        where: { userId: h.users.robel, state: "ABSENT", date: mon },
      }),
    ).toBe(0);
    expect(
      await prisma.attendanceDay.count({ where: { userId: h.users.hana, state: "ABSENT" } }),
    ).toBe(0);

    // The manager knows better: Selam was in, without her phone.
    const boss = await h.me("boss");
    const fix = { userId: h.users.selam!, date: mon, reason: "Phone left at home" };
    const now = at("09:00", tue);
    expect(
      (
        await requestCorrection(
          boss,
          { ...fix, type: "CLOCK_IN", at: at("09:00", mon).toISOString() },
          now,
        )
      ).ok,
    ).toBe(true);
    expect(
      (
        await requestCorrection(
          boss,
          { ...fix, type: "CLOCK_OUT", at: at("17:30", mon).toISOString() },
          now,
        )
      ).ok,
    ).toBe(true);
    expect((await days()).find((d) => d.date === mon)).toMatchObject({
      state: "COMPLETE",
      workedMin: 510,
    });
  });

  it("deletes photos when they expire and keeps the punches", async () => {
    const p = await prisma.attendancePunch.findFirstOrThrow({
      where: { userId: h.users.robel, type: "CLOCK_IN" },
    });
    const taken = at("09:30", mon).getTime();
    await runPhotoRetention(new Date(taken + 89 * 86_400_000), prisma);
    expect(await prisma.attendancePhoto.count({ where: { punchId: p.id } })).toBe(1);
    expect(
      await runPhotoRetention(new Date(taken + 91 * 86_400_000), prisma),
    ).toBeGreaterThanOrEqual(1);
    expect(await prisma.attendancePhoto.count({ where: { punchId: p.id } })).toBe(0);
    expect(await prisma.attendancePunch.count({ where: { id: p.id } })).toBe(1);
  });

  it("tells the right person about phones, flags and corrections", async () => {
    // Selam's phone: waiting, to her manager; decided (by the Admin), to her.
    expect((await queued("attendance_device", "boss")).map((n) => n.title)).toContain(
      "Selam registered an attendance phone",
    );
    expect((await queued("attendance_device", "selam")).map((n) => n.title)).toEqual([
      "Your attendance phone is approved",
    ]);
    // Tigist's flagged punch went to her manager, not to her.
    expect((await queued("attendance_flag", "boss")).length).toBeGreaterThanOrEqual(1);
    expect(await queued("attendance_flag", "tigist")).toHaveLength(0);
    // Yonas asked (to his manager) and was answered (to him).
    expect((await queued("attendance_correction", "boss")).length).toBeGreaterThanOrEqual(1);
    expect((await queued("attendance_correction", "yonas")).map((n) => n.title)).toContain(
      "Your correction for 2026-12-21 was approved",
    );

    // Delivery accepts them: they reach the inbox.
    await h.drain(at("10:00", tue));
    expect(
      await prisma.notification.count({ where: { userId: h.users.boss, kind: "attendance_flag" } }),
    ).toBeGreaterThanOrEqual(1);
    expect(
      await prisma.notification.count({
        where: { userId: h.users.robel, kind: "clock_out_missing" },
      }),
    ).toBe(1);
  });

  it("exports a month for Admins only", async () => {
    const admin = await h.me("admin");
    const month = { kind: "attendance", month: "2026-12" };
    expect((await requestExport(await h.me("boss"), "XLSX", month)).ok).toBe(false);
    expect((await requestExport(admin, "XLSX", { kind: "attendance", month: "2026-13" })).ok).toBe(
      false,
    );
    expect((await requestExport(admin, "XLSX", month)).ok).toBe(true);
    expect(await attendanceExport(await h.me("boss"), "2026-12")).toBeNull();

    const data = await attendanceExport(admin, "2026-12");
    const [summary, days] = data!.sections;
    expect(summary!.rows.find((r) => r[0] === "Yonas")).toEqual([
      "Yonas",
      1,
      0,
      0,
      1,
      40,
      0,
      7.92,
      5,
      0,
    ]);
    expect(days!.rows.find((r) => r[0] === "Yonas")).toEqual([
      "Yonas",
      "2026-12-21",
      "Complete",
      "09:40",
      "",
      "",
      "17:35",
      40,
      7.92,
      5,
      "corrected",
    ]);
    expect(days!.rows.find((r) => r[0] === "Marta")?.[10]).toBe("field");

    const now = at("10:00", tue);
    const params = { kind: "attendance" as const, month: "2026-12" };
    const csvFile = await buildExport(admin, "CSV", params, now);
    expect(csvFile?.fileName).toBe("attendance-2026-12.csv");
    expect(csvFile?.data.toString("utf8")).toContain("Yonas");
    expect((await buildExport(admin, "XLSX", params, now))?.data.subarray(0, 2).toString()).toBe(
      "PK",
    );
    expect((await buildExport(admin, "PDF", params, now))?.data.subarray(0, 4).toString()).toBe(
      "%PDF",
    );
    expect(await buildExport(await h.me("boss"), "CSV", params, now)).toBeNull();
  });
});

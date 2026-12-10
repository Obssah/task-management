/** SPEC.md §15.1 to §15.3 (WORKPLAN A1, A2): offices, entrance screens, phones and punches. */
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
  pendingDevices,
  revokeDevice,
} from "@/server/attendance/devices";
import { site } from "@/server/attendance/passkey";
import {
  attendanceToday,
  beginPunch,
  punch,
  punchPhoto,
  type PunchInput,
} from "@/server/attendance/punch";
import { setFlag } from "@/server/integrations/settings";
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

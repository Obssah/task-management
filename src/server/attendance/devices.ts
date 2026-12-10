/**
 * Attendance phones (SPEC.md §15.3, D78). A person registers one phone by making a passkey on
 * it. It stays pending until their reporting manager or an Admin approves it, so someone who
 * knows a colleague's password cannot register their own phone. Approving a replacement
 * revokes the old phone.
 */
import type { Prisma, PrismaClient } from "@prisma/client";
import { isUuid } from "../access";
import { recordEvent } from "../audit";
import { notify } from "../notifications/enqueue";
import { prisma } from "../db";
import type { CurrentUser } from "../session";
import { registrationOptions, site, verifyRegistration } from "./passkey";
import {
  attendanceGate,
  canManageAttendance,
  isAdmin,
  refuse,
  type AttendanceResult,
  type Refusal,
} from "./scope";

type Db = Prisma.TransactionClient | PrismaClient;

export const CHALLENGE_TTL_MS = 2 * 60_000;

export interface Meta {
  ip?: string | null;
  userAgent?: string | null;
}

/** §15.9: the notice is accepted before anything about the person is recorded. */
export async function acceptAttendanceNotice(
  user: CurrentUser,
  meta: Meta = {},
  now = new Date(),
): Promise<AttendanceResult> {
  const gate = await attendanceGate(user);
  if (gate) return gate;
  await prisma.$transaction(async (tx) => {
    const done = await tx.user.updateMany({
      where: { id: user.id, attendanceNoticeAt: null },
      data: { attendanceNoticeAt: now },
    });
    if (done.count === 0) return;
    await recordEvent(tx, {
      orgId: user.orgId,
      actorId: user.id,
      action: "attendance.notice_accept",
      entityType: "user",
      entityId: user.id,
      source: "WEB",
      ip: meta.ip ?? null,
      userAgent: meta.userAgent ?? null,
    });
  });
  return { ok: true };
}

/** Null when the person may register or punch, otherwise why not. */
export async function identityGate(user: CurrentUser): Promise<Refusal | null> {
  const gate = await attendanceGate(user);
  if (gate) return gate;
  const u = await prisma.user.findUnique({
    where: { id: user.id },
    select: { attendanceNoticeAt: true },
  });
  return u?.attendanceNoticeAt
    ? null
    : refuse("Read and accept the attendance notice first.", "NOTICE");
}

/** Store a challenge for the phone to answer, replacing any earlier one of the same kind. */
export async function issueChallenge(
  db: Db,
  userId: string,
  purpose: "register" | "punch",
  challenge: string,
  now: Date,
): Promise<void> {
  await db.attendanceChallenge.deleteMany({
    where: { OR: [{ userId, purpose }, { expiresAt: { lt: now } }] },
  });
  await db.attendanceChallenge.create({
    data: { userId, purpose, challenge, expiresAt: new Date(now.getTime() + CHALLENGE_TTL_MS) },
  });
}

/** Use up the person's live challenge: a challenge answers one request, once. */
export async function takeChallenge(
  db: Db,
  userId: string,
  purpose: "register" | "punch",
  now: Date,
): Promise<string | null> {
  const c = await db.attendanceChallenge.findFirst({
    where: { userId, purpose, expiresAt: { gt: now } },
    orderBy: { createdAt: "desc" },
  });
  if (!c) return null;
  const used = await db.attendanceChallenge.deleteMany({ where: { id: c.id } });
  return used.count === 1 ? c.challenge : null;
}

const DEVICE = {
  id: true,
  label: true,
  state: true,
  synced: true,
  createdAt: true,
  decidedAt: true,
  lastUsedAt: true,
} as const;

/** The person's own phones: the active one and any waiting for approval. */
export async function myDevices(user: CurrentUser) {
  if (await attendanceGate(user)) return [];
  return prisma.attendanceDevice.findMany({
    where: { userId: user.id, state: { in: ["ACTIVE", "PENDING"] } },
    select: DEVICE,
    orderBy: { createdAt: "desc" },
  });
}

/** The phones of someone the viewer manages, so a lost one can be removed. Empty if not theirs. */
export async function phonesOf(viewer: CurrentUser, userId: string) {
  if ((await attendanceGate(viewer)) || !(await canManageAttendance(viewer, userId))) return [];
  return prisma.attendanceDevice.findMany({
    where: { userId, state: { in: ["ACTIVE", "PENDING"] } },
    select: DEVICE,
    orderBy: { createdAt: "desc" },
  });
}

export async function beginRegistration(
  user: CurrentUser,
  now = new Date(),
): Promise<AttendanceResult<{ options: Awaited<ReturnType<typeof registrationOptions>> }>> {
  const gate = await identityGate(user);
  if (gate) return gate;
  const existing = await prisma.attendanceDevice.findMany({
    where: { userId: user.id, state: { in: ["ACTIVE", "PENDING"] } },
    select: { credentialId: true, transports: true },
  });
  const options = await registrationOptions(site(), user, existing);
  await issueChallenge(prisma, user.id, "register", options.challenge, now);
  return { ok: true, options };
}

/** Who decides for a person: their reporting manager, else the Admins. */
export async function approversFor(db: Db, userId: string, orgId: string): Promise<string[]> {
  const u = await db.user.findUnique({
    where: { id: userId },
    select: { reportingManager: { select: { id: true, deactivatedAt: true } } },
  });
  if (u?.reportingManager && !u.reportingManager.deactivatedAt) return [u.reportingManager.id];
  const admins = await db.user.findMany({
    where: {
      orgId,
      deactivatedAt: null,
      orgRole: { in: ["ADMIN", "SUPER_ADMIN"] },
      id: { not: userId },
    },
    select: { id: true },
  });
  return admins.map((a) => a.id);
}

export async function finishRegistration(
  user: CurrentUser,
  response: unknown,
  label: string,
  meta: Meta = {},
  now = new Date(),
): Promise<AttendanceResult<{ id: string }>> {
  const gate = await identityGate(user);
  if (gate) return gate;
  const name = typeof label === "string" ? label.trim() : "";
  if (name.length < 1 || name.length > 60)
    return refuse("Name the phone, for example Samsung A54.", "INVALID");

  const challenge = await takeChallenge(prisma, user.id, "register", now);
  const credential = challenge ? await verifyRegistration(site(), challenge, response) : null;
  if (!credential)
    return refuse("The phone could not be registered. Start again from this phone.", "IDENTITY");

  return prisma.$transaction(async (tx) => {
    const taken = await tx.attendanceDevice.findUnique({
      where: { credentialId: credential.credentialId },
      select: { id: true },
    });
    if (taken) return refuse("This phone is already registered.", "CONFLICT");
    // One request at a time: a newer one replaces an older one still waiting.
    await tx.attendanceDevice.updateMany({
      where: { userId: user.id, state: "PENDING" },
      data: { state: "REVOKED", decidedAt: now },
    });
    const device = await tx.attendanceDevice.create({
      data: {
        orgId: user.orgId,
        userId: user.id,
        credentialId: credential.credentialId,
        publicKey: new Uint8Array(credential.publicKey),
        counter: credential.counter,
        transports: credential.transports,
        synced: credential.synced,
        label: name,
        userAgent: meta.userAgent?.slice(0, 500) ?? null,
      },
    });
    await recordEvent(tx, {
      orgId: user.orgId,
      actorId: user.id,
      action: "attendance.device_register",
      entityType: "attendance_device",
      entityId: device.id,
      changes: { userId: user.id, label: name, synced: credential.synced },
      source: "WEB",
      ip: meta.ip ?? null,
      userAgent: meta.userAgent ?? null,
      notify: [user.id, ...(await approversFor(tx, user.id, user.orgId))],
    });
    await notify(tx, {
      orgId: user.orgId,
      kind: "attendance_device",
      recipients: await approversFor(tx, user.id, user.orgId),
      actorId: user.id,
      title: `${user.name} registered an attendance phone`,
      body: "It cannot be used until you approve it. Check it is really their phone.",
      url: "/attendance/review",
    });
    return { ok: true as const, id: device.id };
  });
}

/** Phones waiting for this viewer's decision: direct reports', or everyone's for Admins. */
export async function pendingDevices(viewer: CurrentUser) {
  if (await attendanceGate(viewer)) return [];
  const rows = await prisma.attendanceDevice.findMany({
    where: { orgId: viewer.orgId, state: "PENDING" },
    select: { ...DEVICE, userId: true, userAgent: true },
    orderBy: { createdAt: "asc" },
  });
  const people = await prisma.user.findMany({
    where: {
      id: { in: rows.map((r) => r.userId) },
      ...(isAdmin(viewer) ? {} : { reportingManagerId: viewer.id }),
    },
    select: { id: true, name: true },
  });
  const names = new Map(people.map((p) => [p.id, p.name]));
  return rows
    .filter((r) => names.has(r.userId))
    .map((r) => ({ ...r, person: names.get(r.userId)! }));
}

/** Approve or reject a pending phone. Approving it revokes the person's previous phone. */
export async function decideDevice(
  viewer: CurrentUser,
  deviceId: string,
  approve: boolean,
  now = new Date(),
): Promise<AttendanceResult> {
  const gate = await attendanceGate(viewer);
  if (gate) return gate;
  if (!isUuid(deviceId)) return refuse("Phone not found.", "NOT_FOUND");
  const device = await prisma.attendanceDevice.findFirst({
    where: { id: deviceId, orgId: viewer.orgId },
  });
  if (!device) return refuse("Phone not found.", "NOT_FOUND");
  // Nobody approves their own phone, except the Super Admin, who has nobody above them.
  const own = device.userId === viewer.id;
  if (own ? viewer.orgRole !== "SUPER_ADMIN" : !(await canManageAttendance(viewer, device.userId)))
    return refuse(
      own ? "Someone else has to approve your phone." : "Phone not found.",
      own ? "FORBIDDEN" : "NOT_FOUND",
    );

  return prisma.$transaction(async (tx) => {
    // One decision at a time per person. Nothing is touched unless this phone is still
    // waiting: a second approval must not revoke the phone the first one made active.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"attendance:" + device.userId}))`;
    const waiting = await tx.attendanceDevice.count({ where: { id: deviceId, state: "PENDING" } });
    if (waiting === 0) return refuse("This phone has already been decided.", "CONFLICT");
    if (approve)
      await tx.attendanceDevice.updateMany({
        where: { userId: device.userId, state: "ACTIVE" },
        data: { state: "REVOKED", decidedAt: now },
      });
    await tx.attendanceDevice.update({
      where: { id: deviceId },
      data: { state: approve ? "ACTIVE" : "REVOKED", decidedById: viewer.id, decidedAt: now },
    });
    await recordEvent(tx, {
      orgId: viewer.orgId,
      actorId: viewer.id,
      action: approve ? "attendance.device_approve" : "attendance.device_reject",
      entityType: "attendance_device",
      entityId: deviceId,
      changes: { userId: device.userId, label: device.label },
      source: "WEB",
      notify: [device.userId],
    });
    await notify(tx, {
      orgId: viewer.orgId,
      kind: "attendance_device",
      recipients: [device.userId],
      actorId: viewer.id,
      title: approve
        ? "Your attendance phone is approved"
        : "Your attendance phone was not approved",
      body: approve
        ? "You can clock in with it from now on."
        : "Talk to your manager, then register the phone again.",
      url: "/attendance",
    });
    return { ok: true as const };
  });
}

/** Remove a phone: the person's own, a report's, or anyone's for Admins. */
export async function revokeDevice(
  viewer: CurrentUser,
  deviceId: string,
  now = new Date(),
): Promise<AttendanceResult> {
  const gate = await attendanceGate(viewer);
  if (gate) return gate;
  if (!isUuid(deviceId)) return refuse("Phone not found.", "NOT_FOUND");
  const device = await prisma.attendanceDevice.findFirst({
    where: { id: deviceId, orgId: viewer.orgId, state: { in: ["ACTIVE", "PENDING"] } },
  });
  if (
    !device ||
    (device.userId !== viewer.id && !(await canManageAttendance(viewer, device.userId)))
  )
    return refuse("Phone not found.", "NOT_FOUND");
  await prisma.$transaction(async (tx) => {
    await tx.attendanceDevice.update({
      where: { id: deviceId },
      data: { state: "REVOKED", decidedById: viewer.id, decidedAt: now },
    });
    await recordEvent(tx, {
      orgId: viewer.orgId,
      actorId: viewer.id,
      action: "attendance.device_revoke",
      entityType: "attendance_device",
      entityId: deviceId,
      changes: { userId: device.userId, label: device.label },
      source: "WEB",
      notify: [device.userId],
    });
  });
  return { ok: true };
}

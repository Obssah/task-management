/**
 * Offices and their entrance screens (SPEC.md §15.2). Admins set the pin and radius and pair a
 * screen with a one-time link. A paired screen can ask for the current entrance code and
 * nothing else; the secret the codes come from stays on the server.
 */
import { randomBytes } from "node:crypto";
import { validCoordinates } from "@/lib/domain/attendance";
import { codeExpiresAt, codeStep, entranceCode } from "@/lib/domain/attendance-code";
import { isUuid } from "../access";
import { recordEvent } from "../audit";
import { prisma } from "../db";
import { isEnabled } from "../flags";
import { newToken, tokenHash } from "../invite-tokens";
import type { CurrentUser } from "../session";
import { attendanceGate, isAdmin, refuse, type AttendanceResult, type Refusal } from "./scope";

export interface OfficeInput {
  name: string;
  latitude: number;
  longitude: number;
  radiusM: number;
  timezone: string;
}

const RADIUS = { min: 20, max: 2000 };

function validTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function officeProblem(i: OfficeInput): string | null {
  const name = i.name?.trim() ?? "";
  if (name.length < 1 || name.length > 100)
    return "Give the office a name of up to 100 characters.";
  if (!validCoordinates(i)) return "Set the office pin: a latitude and a longitude.";
  if (!Number.isInteger(i.radiusM) || i.radiusM < RADIUS.min || i.radiusM > RADIUS.max)
    return `The radius must be between ${RADIUS.min} and ${RADIUS.max} metres.`;
  if (!validTimezone(i.timezone)) return "Choose a valid time zone.";
  return null;
}

async function adminGate(user: CurrentUser): Promise<Refusal | null> {
  const gate = await attendanceGate(user);
  if (gate) return gate;
  return isAdmin(user) ? null : refuse("Only Admins manage offices.", "FORBIDDEN");
}

const OFFICE = {
  id: true,
  name: true,
  latitude: true,
  longitude: true,
  radiusM: true,
  timezone: true,
  archivedAt: true,
} as const;

/** Offices of the organisation, without their secrets. */
export async function listOffices(user: CurrentUser) {
  if (await attendanceGate(user)) return [];
  return prisma.office.findMany({
    where: { orgId: user.orgId, ...(isAdmin(user) ? {} : { archivedAt: null }) },
    select: {
      ...OFFICE,
      ...(isAdmin(user)
        ? {
            displays: {
              where: { revokedAt: null },
              select: { id: true, label: true, lastSeenAt: true, createdAt: true },
              orderBy: { createdAt: "asc" as const },
            },
          }
        : {}),
    },
    orderBy: { name: "asc" },
  });
}

export async function createOffice(
  user: CurrentUser,
  input: OfficeInput,
): Promise<AttendanceResult<{ id: string }>> {
  const gate = await adminGate(user);
  if (gate) return gate;
  const problem = officeProblem(input);
  if (problem) return refuse(problem, "INVALID");
  const id = await prisma.$transaction(async (tx) => {
    const office = await tx.office.create({
      data: {
        orgId: user.orgId,
        name: input.name.trim(),
        latitude: input.latitude,
        longitude: input.longitude,
        radiusM: input.radiusM,
        timezone: input.timezone,
        qrSecret: randomBytes(32).toString("base64url"),
      },
    });
    await recordEvent(tx, {
      orgId: user.orgId,
      actorId: user.id,
      action: "office.create",
      entityType: "office",
      entityId: office.id,
      changes: { name: office.name, radiusM: office.radiusM },
      source: "WEB",
    });
    return office.id;
  });
  return { ok: true, id };
}

export async function updateOffice(
  user: CurrentUser,
  officeId: string,
  input: OfficeInput,
): Promise<AttendanceResult> {
  const gate = await adminGate(user);
  if (gate) return gate;
  const problem = officeProblem(input);
  if (problem) return refuse(problem, "INVALID");
  if (!isUuid(officeId)) return refuse("Office not found.", "NOT_FOUND");
  return prisma.$transaction(async (tx) => {
    const before = await tx.office.findFirst({ where: { id: officeId, orgId: user.orgId } });
    if (!before) return refuse("Office not found.", "NOT_FOUND");
    await tx.office.update({
      where: { id: officeId },
      data: {
        name: input.name.trim(),
        latitude: input.latitude,
        longitude: input.longitude,
        radiusM: input.radiusM,
        timezone: input.timezone,
      },
    });
    await recordEvent(tx, {
      orgId: user.orgId,
      actorId: user.id,
      action: "office.update",
      entityType: "office",
      entityId: officeId,
      // Moving the pin or widening the radius changes who can punch: keep both values.
      changes: {
        from: {
          latitude: before.latitude,
          longitude: before.longitude,
          radiusM: before.radiusM,
        },
        to: { latitude: input.latitude, longitude: input.longitude, radiusM: input.radiusM },
      },
      source: "WEB",
    });
    return { ok: true as const };
  });
}

/** Archive or restore. An archived office accepts no punches and its screens stop working. */
export async function setOfficeArchived(
  user: CurrentUser,
  officeId: string,
  archived: boolean,
  now = new Date(),
): Promise<AttendanceResult> {
  const gate = await adminGate(user);
  if (gate) return gate;
  if (!isUuid(officeId)) return refuse("Office not found.", "NOT_FOUND");
  return prisma.$transaction(async (tx) => {
    const done = await tx.office.updateMany({
      where: { id: officeId, orgId: user.orgId },
      data: { archivedAt: archived ? now : null },
    });
    if (done.count === 0) return refuse("Office not found.", "NOT_FOUND");
    await recordEvent(tx, {
      orgId: user.orgId,
      actorId: user.id,
      action: archived ? "office.archive" : "office.restore",
      entityType: "office",
      entityId: officeId,
      source: "WEB",
    });
    return { ok: true as const };
  });
}

/**
 * Pair an entrance screen. The token is returned once, for the link the screen opens; only
 * its hash is stored.
 */
export async function pairDisplay(
  user: CurrentUser,
  officeId: string,
  label: string,
): Promise<AttendanceResult<{ id: string; token: string }>> {
  const gate = await adminGate(user);
  if (gate) return gate;
  const name = label?.trim() ?? "";
  if (name.length < 1 || name.length > 60)
    return refuse("Name the screen, for example Front door.", "INVALID");
  if (!isUuid(officeId)) return refuse("Office not found.", "NOT_FOUND");
  const token = newToken();
  return prisma.$transaction(async (tx) => {
    const office = await tx.office.findFirst({
      where: { id: officeId, orgId: user.orgId, archivedAt: null },
      select: { id: true },
    });
    if (!office) return refuse("Office not found.", "NOT_FOUND");
    const display = await tx.officeDisplay.create({
      data: {
        orgId: user.orgId,
        officeId,
        label: name,
        tokenHash: tokenHash(token),
        createdById: user.id,
      },
    });
    await recordEvent(tx, {
      orgId: user.orgId,
      actorId: user.id,
      action: "office.display_pair",
      entityType: "office",
      entityId: officeId,
      changes: { displayId: display.id, label: name },
      source: "WEB",
    });
    return { ok: true as const, id: display.id, token };
  });
}

export async function revokeDisplay(
  user: CurrentUser,
  displayId: string,
  now = new Date(),
): Promise<AttendanceResult> {
  const gate = await adminGate(user);
  if (gate) return gate;
  if (!isUuid(displayId)) return refuse("Screen not found.", "NOT_FOUND");
  return prisma.$transaction(async (tx) => {
    const display = await tx.officeDisplay.findFirst({
      where: { id: displayId, orgId: user.orgId, revokedAt: null },
    });
    if (!display) return refuse("Screen not found.", "NOT_FOUND");
    await tx.officeDisplay.update({ where: { id: displayId }, data: { revokedAt: now } });
    await recordEvent(tx, {
      orgId: user.orgId,
      actorId: user.id,
      action: "office.display_revoke",
      entityType: "office",
      entityId: display.officeId,
      changes: { displayId },
      source: "WEB",
    });
    return { ok: true as const };
  });
}

export interface DisplayCode {
  office: string;
  /** The screen's clock shows the office's time. */
  timezone: string;
  /** What the QR code holds: the punch page with the office and the current code. */
  url: string;
  expiresAt: string;
  serverNow: string;
}

/** How often a screen's "last seen" is written, so a poll every few seconds is one read. */
const SEEN_EVERY_MS = 60_000;

/** The current entrance code for a paired screen, or null if the token is not a live screen. */
export async function displayCode(token: string, now = new Date()): Promise<DisplayCode | null> {
  if (!token || token.length > 200) return null;
  const display = await prisma.officeDisplay.findUnique({
    where: { tokenHash: tokenHash(token) },
    select: {
      id: true,
      orgId: true,
      revokedAt: true,
      lastSeenAt: true,
      office: {
        select: { id: true, name: true, timezone: true, qrSecret: true, archivedAt: true },
      },
    },
  });
  if (!display || display.revokedAt || display.office.archivedAt) return null;
  if (!(await isEnabled(display.orgId, "attendance"))) return null;
  if (!display.lastSeenAt || now.getTime() - display.lastSeenAt.getTime() > SEEN_EVERY_MS)
    await prisma.officeDisplay.update({ where: { id: display.id }, data: { lastSeenAt: now } });

  const code = entranceCode(display.office.qrSecret, display.office.id, codeStep(now));
  const url = new URL("/attendance/punch", process.env.APP_URL ?? "http://localhost:3000");
  url.searchParams.set("o", display.office.id);
  url.searchParams.set("c", code);
  return {
    office: display.office.name,
    timezone: display.office.timezone,
    url: url.href,
    expiresAt: codeExpiresAt(now).toISOString(),
    serverNow: now.toISOString(),
  };
}

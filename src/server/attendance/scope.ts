/**
 * Who may use and see attendance (SPEC.md §15.7). A person sees their own; their reporting
 * manager sees their direct reports'; Admins see everyone. Guests have no attendance.
 */
import { prisma } from "../db";
import { isEnabled } from "../flags";
import type { CurrentUser } from "../session";

export type AttendanceResult<T = object> =
  | ({ ok: true } & T)
  | {
      ok: false;
      error: string;
      code:
        | "NOT_FOUND"
        | "FORBIDDEN"
        | "INVALID"
        | "CONFLICT"
        /** The entrance code is wrong or too old. */
        | "CODE"
        | "OUTSIDE"
        | "IMPRECISE"
        /** The attendance notice has not been accepted (§15.9). */
        | "NOTICE"
        /** No approved phone, or its passkey check failed (§15.3). */
        | "IDENTITY"
        /** The punch photo is missing or not a photo (§15.3). */
        | "PHOTO";
    };

export type Refusal = Extract<AttendanceResult, { ok: false }>;

export const refuse = (error: string, code: Refusal["code"]): Refusal => ({
  ok: false,
  error,
  code,
});

export const isAdmin = (u: Pick<CurrentUser, "orgRole">) =>
  u.orgRole === "ADMIN" || u.orgRole === "SUPER_ADMIN";

/** Null when the person may use attendance, otherwise why not. */
export async function attendanceGate(user: CurrentUser): Promise<Refusal | null> {
  // Off looks the same as absent: no hint that the feature exists (§13.5).
  if (!(await isEnabled(user.orgId, "attendance"))) return refuse("Not found.", "NOT_FOUND");
  if (user.orgRole === "GUEST") return refuse("Guests have no attendance.", "FORBIDDEN");
  return null;
}

/** May this viewer see and decide on that person's attendance? */
export async function canManageAttendance(viewer: CurrentUser, userId: string): Promise<boolean> {
  const u = await prisma.user.findUnique({
    where: { id: userId },
    select: { orgId: true, reportingManagerId: true },
  });
  if (!u || u.orgId !== viewer.orgId) return false;
  return isAdmin(viewer) || u.reportingManagerId === viewer.id;
}

export async function canViewAttendance(viewer: CurrentUser, userId: string): Promise<boolean> {
  return userId === viewer.id || canManageAttendance(viewer, userId);
}

export interface ManagedPerson {
  id: string;
  name: string;
  timezone: string;
}

/**
 * The people whose attendance this viewer manages: everyone for Admins (themselves
 * included, for the board), direct reports for a reporting manager. Guests and people who
 * have left are not on it.
 */
export async function managedPeople(viewer: CurrentUser): Promise<ManagedPerson[]> {
  return prisma.user.findMany({
    where: {
      orgId: viewer.orgId,
      deactivatedAt: null,
      orgRole: { not: "GUEST" },
      ...(isAdmin(viewer) ? {} : { reportingManagerId: viewer.id }),
    },
    select: { id: true, name: true, timezone: true },
    orderBy: { name: "asc" },
  });
}

/** For menus: is attendance on for this person, and do they look after anyone's? */
export async function attendanceAccess(
  viewer: CurrentUser,
): Promise<{ on: boolean; manages: boolean }> {
  if (await attendanceGate(viewer)) return { on: false, manages: false };
  if (isAdmin(viewer)) return { on: true, manages: true };
  const reports = await prisma.user.count({
    where: { orgId: viewer.orgId, reportingManagerId: viewer.id, deactivatedAt: null },
  });
  return { on: true, manages: reports > 0 };
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** A real calendar date written YYYY-MM-DD. */
export function isDate(value: unknown): value is string {
  if (typeof value !== "string" || !DATE.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number) as [number, number, number];
  const at = new Date(Date.UTC(y, m - 1, d));
  return at.getUTCFullYear() === y && at.getUTCMonth() === m - 1 && at.getUTCDate() === d;
}

/** Whole days from one date to another. */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

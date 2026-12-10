"use server";

/** Admin → Attendance (SPEC.md §15.2, §15.5). The services check the role and write the audit log. */
import { revalidatePath } from "next/cache";
import {
  createOffice,
  pairDisplay,
  revokeDisplay,
  setOfficeArchived,
  updateOffice,
} from "@/server/attendance/offices";
import { saveAttendanceRules } from "@/server/attendance/rules";
import { requireUserForAction } from "@/server/session";

function done<T extends { ok: boolean }>(r: T): T {
  if (r.ok) revalidatePath("/admin");
  return r;
}

export async function saveOfficeAction(
  id: string | null,
  input: { name: string; latitude: number; longitude: number; radiusM: number; timezone: string },
) {
  const user = await requireUserForAction();
  const office = {
    name: String(input?.name ?? ""),
    latitude: Number(input?.latitude ?? Number.NaN),
    longitude: Number(input?.longitude ?? Number.NaN),
    radiusM: Number(input?.radiusM),
    timezone: String(input?.timezone ?? ""),
  };
  return done(id ? await updateOffice(user, String(id), office) : await createOffice(user, office));
}

export async function archiveOfficeAction(id: string, archived: boolean) {
  const user = await requireUserForAction();
  return done(await setOfficeArchived(user, String(id), archived === true));
}

/** Answers with the screen's link once; only a hash of its token is kept. */
export async function pairDisplayAction(officeId: string, label: string) {
  const user = await requireUserForAction();
  const r = await pairDisplay(user, String(officeId), String(label ?? ""));
  if (!r.ok) return r;
  revalidatePath("/admin");
  const url = new URL(`/display/${r.token}`, process.env.APP_URL ?? "http://localhost:3000");
  return { ok: true as const, url: url.href };
}

export async function revokeDisplayAction(id: string) {
  const user = await requireUserForAction();
  return done(await revokeDisplay(user, String(id)));
}

export async function saveAttendanceRulesAction(input: Record<string, unknown>) {
  const user = await requireUserForAction();
  return done(
    await saveAttendanceRules(user, {
      graceMin: Number(input?.graceMin),
      lunchMaxMin: Number(input?.lunchMaxMin),
      accuracyM: Number(input?.accuracyM),
      autoCloseMin: Number(input?.autoCloseMin),
      photoDays: Number(input?.photoDays),
    }),
  );
}

"use server";

/**
 * Report actions (SPEC.md §9): exports, scheduled reports, scorecard notes and settings.
 * Thin wrappers: authenticate, coerce input, call the service, which does every check.
 */
import { revalidatePath } from "next/cache";
import { createSchedule, deleteSchedule, requestExport } from "@/server/kpi/exports";
import { addScorecardNote, saveScorecardSettings } from "@/server/kpi/scorecard";
import { allow } from "@/server/rate-limit";
import { requireUserForAction } from "@/server/session";

const str = (v: unknown) => String(v ?? "");
const SLOW = {
  ok: false as const,
  error: "Too many exports in a short time. Try again in a minute.",
};

export async function requestExportAction(format: string, params: unknown) {
  const user = await requireUserForAction();
  if (!(await allow("export", user.id))) return SLOW;
  const r = await requestExport(user, str(format), params);
  if (r.ok) revalidatePath("/dashboard");
  return r;
}

export async function createScheduleAction(input: {
  name: string;
  format: string;
  cadence: string;
  params: unknown;
}) {
  const user = await requireUserForAction();
  const r = await createSchedule(user, {
    name: str(input?.name),
    format: str(input?.format),
    cadence: str(input?.cadence),
    params: input?.params,
  });
  if (r.ok) revalidatePath("/dashboard");
  return r;
}

export async function deleteScheduleAction(id: string) {
  const r = await deleteSchedule(await requireUserForAction(), str(id));
  if (r.ok) revalidatePath("/dashboard");
  return r;
}

export async function addScorecardNoteAction(subjectId: string, period: string, body: string) {
  const r = await addScorecardNote(
    await requireUserForAction(),
    str(subjectId),
    str(period),
    str(body),
  );
  if (r.ok) revalidatePath("/scorecard");
  return r;
}

export async function saveScorecardSettingsAction(input: {
  weights: Record<string, number>;
  minSample: number;
}) {
  const r = await saveScorecardSettings(await requireUserForAction(), {
    weights: input?.weights ?? {},
    minSample: Number(input?.minSample),
  });
  if (r.ok) revalidatePath("/admin");
  return r;
}

"use server";

/**
 * Activity, audit and privacy actions (SPEC.md §6). Thin wrappers: authenticate, coerce input,
 * call the service, which does every permission check.
 */
import { revalidatePath } from "next/cache";
import { restoreDescription } from "@/server/history";
import * as privacy from "@/server/privacy";
import { requireUserForAction } from "@/server/session";

const str = (v: unknown) => String(v ?? "");

export async function restoreDescriptionAction(
  taskId: string,
  revisionId: string,
  version: number,
) {
  const r = await restoreDescription(
    await requireUserForAction(),
    str(taskId),
    str(revisionId),
    Number(version),
  );
  return r.ok ? { ok: true as const } : { ok: false as const, error: r.error };
}

/** The notice's "Got it" form posts here; the layout re-renders without the notice. */
export async function acknowledgePrivacyAction() {
  await privacy.acknowledgePrivacyNotice(await requireUserForAction());
  revalidatePath("/", "layout");
}

"use server";

/**
 * Personal API tokens (SPEC.md §10). Every call acts on the signed-in person's own tokens; the
 * token service checks the feature flag, role, scopes and limits and writes the audit log.
 */
import { revalidatePath } from "next/cache";
import { removeFeed, resetFeed } from "@/server/integrations/calendar";
import { createToken, revokeToken } from "@/server/integrations/tokens";
import { requireUserForAction } from "@/server/session";

export async function createTokenAction(input: {
  name: string;
  scopes: string[];
  expiresInDays: number | null;
}): Promise<{ ok: true; token: string } | { ok: false; error: string }> {
  const user = await requireUserForAction();
  const r = await createToken(user, {
    name: String(input.name ?? ""),
    scopes: Array.isArray(input.scopes) ? input.scopes.map(String) : [],
    expiresInDays: input.expiresInDays === null ? null : Number(input.expiresInDays),
  });
  if (!r.ok) return r;
  revalidatePath("/settings/developer");
  return { ok: true, token: r.token };
}

export async function revokeTokenAction(id: string): Promise<{ ok: boolean }> {
  const user = await requireUserForAction();
  const ok = await revokeToken(user, String(id));
  revalidatePath("/settings/developer");
  return { ok };
}

export async function resetCalendarAction(): Promise<
  { ok: true; url: string } | { ok: false; error: string }
> {
  const user = await requireUserForAction();
  const r = await resetFeed(user, process.env.APP_URL ?? "http://localhost:3000");
  revalidatePath("/settings/developer");
  return r;
}

export async function removeCalendarAction(): Promise<{ ok: boolean }> {
  const user = await requireUserForAction();
  const ok = await removeFeed(user);
  revalidatePath("/settings/developer");
  return { ok };
}

"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { auth } from "@/server/auth";
import { recordEvent } from "@/server/audit";
import { auditWeb } from "@/server/audit-user";
import { prisma } from "@/server/db";
import { getCurrentUser } from "@/server/session";

async function me() {
  // Security settings stay reachable while 2FA setup is pending, so no 2FA gate here.
  const user = await getCurrentUser();
  if (!user) redirect("/sign-in");
  return user;
}

export async function revokeSessionAction(sessionId: string) {
  const user = await me();
  const { count } = await prisma.session.deleteMany({
    where: { id: String(sessionId), userId: user.id },
  });
  if (count)
    await auditWeb({
      orgId: user.orgId,
      actorId: user.id,
      action: "auth.session_revoke",
      entityType: "user",
      entityId: user.id,
      changes: { sessionId },
    });
  revalidatePath("/settings/security");
}

export async function signOutEverywhereAction() {
  const user = await me();
  await prisma.$transaction(async (tx) => {
    await tx.session.deleteMany({ where: { userId: user.id } });
    // End live realtime connections on every device too.
    await recordEvent(tx, {
      orgId: user.orgId,
      actorId: user.id,
      action: "auth.sessions_revoked",
      entityType: "user",
      entityId: user.id,
      source: "WEB",
      notify: [user.id],
      notice: { kind: "session_revoked" },
    });
  });
  await auditWeb({
    orgId: user.orgId,
    actorId: user.id,
    action: "auth.sign_out_everywhere",
    entityType: "user",
    entityId: user.id,
  });
  redirect("/sign-in");
}

export async function signOutAction() {
  const user = await me();
  await auth.api.signOut({ headers: await headers() });
  await auditWeb({
    orgId: user.orgId,
    actorId: user.id,
    action: "auth.logout",
    entityType: "user",
    entityId: user.id,
  });
  redirect("/sign-in");
}

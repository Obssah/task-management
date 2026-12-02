"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { auth } from "@/server/auth";
import { acceptInvitation } from "@/server/invitations";

export async function acceptInvitationAction(
  token: string,
  name: string,
  password: string,
): Promise<{ error: string } | void> {
  const result = await acceptInvitation(String(token), String(name), String(password));
  if ("error" in result) return result;
  await auth.api.signInEmail({
    body: { email: result.email, password: String(password) },
    headers: await headers(),
  });
  redirect("/my-tasks");
}

/** Invitations (SPEC.md §1.4): the only way an account comes to exist. */
import { randomBytes } from "node:crypto";
import type { OrgRole } from "@prisma/client";
import { recordEvent } from "./audit";
import { emailDomainAllowed, tokenHash } from "./auth";
import { prisma } from "./db";
import { hashPassword, PASSWORD_MIN } from "./passwords";

export const INVITATION_TTL_MS = 7 * 86_400_000;

export async function findOpenInvitation(token: string) {
  if (!token || token.length > 200) return null;
  const inv = await prisma.invitation.findUnique({
    where: { tokenHash: tokenHash(token) },
    include: { org: true },
  });
  if (!inv || inv.status !== "PENDING" || inv.expiresAt <= new Date()) return null;
  return inv;
}

export async function createInvitation(input: {
  orgId: string;
  invitedById: string;
  email: string;
  name: string;
  orgRole: OrgRole;
  reportingManagerId: string | null;
}): Promise<{ token: string } | { error: string }> {
  const email = input.email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: "Enter a valid email address." };
  const org = await prisma.organization.findUniqueOrThrow({ where: { id: input.orgId } });
  if (!emailDomainAllowed(email, org.allowedEmailDomains)) {
    return {
      error: `Only these email domains can be invited: ${org.allowedEmailDomains.join(", ")}.`,
    };
  }
  if (await prisma.user.findUnique({ where: { email } }))
    return { error: "Someone with that email already has an account." };
  const token = randomBytes(32).toString("base64url");
  await prisma.$transaction(async (tx) => {
    // A new invitation replaces any still-pending one for the same email.
    await tx.invitation.updateMany({
      where: { orgId: input.orgId, email, status: "PENDING" },
      data: { status: "REVOKED" },
    });
    const inv = await tx.invitation.create({
      data: {
        orgId: input.orgId,
        email,
        name: input.name.trim() || email,
        orgRole: input.orgRole,
        reportingManagerId: input.reportingManagerId,
        tokenHash: tokenHash(token),
        invitedById: input.invitedById,
        expiresAt: new Date(Date.now() + INVITATION_TTL_MS),
      },
    });
    await recordEvent(tx, {
      orgId: input.orgId,
      actorId: input.invitedById,
      action: "invitation.create",
      entityType: "invitation",
      entityId: inv.id,
      changes: { email, orgRole: input.orgRole },
      source: "WEB",
    });
  });
  return { token };
}

export async function acceptInvitation(
  token: string,
  name: string,
  password: string,
): Promise<{ email: string } | { error: string }> {
  if (password.length < PASSWORD_MIN || password.length > 128)
    return { error: `Use at least ${PASSWORD_MIN} characters.` };
  const inv = await findOpenInvitation(token);
  if (!inv) return { error: "This invitation has expired or was already used." };
  if (!emailDomainAllowed(inv.email, inv.org.allowedEmailDomains))
    return { error: "This email domain is no longer allowed." };
  const passwordHash = await hashPassword(password);
  try {
    await prisma.$transaction(async (tx) => {
      // Claim the invitation first; a second concurrent accept finds nothing to update.
      const claimed = await tx.invitation.updateMany({
        where: { id: inv.id, status: "PENDING" },
        data: { status: "ACCEPTED", acceptedAt: new Date() },
      });
      if (claimed.count !== 1) throw new Error("already used");
      const user = await tx.user.create({
        data: {
          orgId: inv.orgId,
          email: inv.email,
          name: name.trim().slice(0, 100) || inv.name,
          emailVerified: true, // the invitation link proves the address
          orgRole: inv.orgRole,
          reportingManagerId: inv.reportingManagerId,
          timezone: inv.org.timezone,
        },
      });
      await tx.account.create({
        data: {
          userId: user.id,
          accountId: user.id,
          providerId: "credential",
          password: passwordHash,
        },
      });
      await recordEvent(tx, {
        orgId: inv.orgId,
        actorId: user.id,
        action: "invitation.accept",
        entityType: "user",
        entityId: user.id,
        changes: { invitationId: inv.id, orgRole: inv.orgRole },
        source: "WEB",
      });
    });
  } catch {
    return { error: "This invitation has expired or was already used." };
  }
  return { email: inv.email };
}

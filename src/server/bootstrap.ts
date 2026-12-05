/**
 * Production bootstrap (WORKPLAN L7). Accounts exist only by invitation (SPEC.md §1.4) and the
 * demo seed refuses to run in production, so a new installation has no way in. This creates the
 * organisation and invites its first Super Admin. The person opens the link and sets their own
 * password, so the command never handles one.
 *
 * Runs once, on an empty database: once an organisation exists, its Super Admin invites
 * everyone else from the app.
 */
import type { PrismaClient } from "@prisma/client";
import { recordEvent } from "./audit";
import { prisma } from "./db";
import { INVITATION_TTL_MS, newToken, tokenHash } from "./invite-tokens";

export interface BootstrapInput {
  orgName: string;
  /** IANA time zone, e.g. Africa/Addis_Ababa. */
  timezone: string;
  email: string;
  name: string;
}

export type BootstrapResult =
  | { ok: true; orgId: string; invitationId: string; token: string; expiresAt: Date }
  | { ok: false; error: string };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function validTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** The first problem with the input, or null. */
export function bootstrapInputProblem(i: BootstrapInput): string | null {
  const orgName = i.orgName.trim();
  if (!orgName || orgName.length > 100)
    return "Give the organisation a name (up to 100 characters).";
  if (!validTimeZone(i.timezone))
    return `Unknown time zone "${i.timezone}". Use an IANA name such as Africa/Addis_Ababa.`;
  if (!EMAIL.test(i.email.trim())) return "Enter a valid email address for the Super Admin.";
  const name = i.name.trim();
  if (!name || name.length > 100) return "Give the Super Admin's name (up to 100 characters).";
  return null;
}

export async function bootstrapOrganisation(
  input: BootstrapInput,
  opts: { db?: PrismaClient; onlyIfEmpty?: boolean } = {},
): Promise<BootstrapResult> {
  const db = opts.db ?? prisma;
  const problem = bootstrapInputProblem(input);
  if (problem) return { ok: false, error: problem };
  const email = input.email.trim().toLowerCase();
  const token = newToken();
  const expiresAt = new Date(Date.now() + INVITATION_TTL_MS);

  return db.$transaction(async (tx) => {
    // Two runs at once must not both find the database empty.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('bootstrap-organisation'))`;
    if ((opts.onlyIfEmpty ?? true) && (await tx.organization.count()) > 0)
      return {
        ok: false,
        error:
          "An organisation already exists, so there is nothing to bootstrap. Its Super Admin invites people from Admin settings.",
      };
    if (await tx.user.findUnique({ where: { email } }))
      return { ok: false, error: "Someone with that email already has an account." };

    const org = await tx.organization.create({
      data: { name: input.orgName.trim(), timezone: input.timezone },
    });
    const invitation = await tx.invitation.create({
      data: {
        orgId: org.id,
        email,
        name: input.name.trim(),
        orgRole: "SUPER_ADMIN",
        reportingManagerId: null,
        tokenHash: tokenHash(token),
        invitedById: null,
        expiresAt,
      },
    });
    await recordEvent(tx, {
      orgId: org.id,
      actorId: null,
      action: "invitation.create",
      entityType: "invitation",
      entityId: invitation.id,
      changes: { email, orgRole: "SUPER_ADMIN", via: "bootstrap" },
      source: "SYSTEM",
    });
    return { ok: true, orgId: org.id, invitationId: invitation.id, token, expiresAt };
  });
}

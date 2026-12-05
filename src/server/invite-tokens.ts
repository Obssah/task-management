/**
 * Invitation token and email-domain rules (SPEC.md §1.4), kept apart from ./auth so that
 * commands such as the production bootstrap can use them without starting Better Auth.
 */
import { createHash, randomBytes } from "node:crypto";

export const INVITATION_TTL_MS = 7 * 86_400_000;

/** 256 random bits, URL-safe. Only its hash is stored. */
export function newToken(): string {
  return randomBytes(32).toString("base64url");
}

export function tokenHash(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function emailDomainAllowed(email: string, allowed: readonly string[]): boolean {
  if (allowed.length === 0) return true;
  const domain = email.split("@")[1]?.toLowerCase() ?? "";
  return allowed.some((d) => d.toLowerCase() === domain);
}

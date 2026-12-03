/**
 * Personal API tokens (SPEC.md §10). The token is shown once; only its SHA-256 is stored
 * (tokens are 256 random bits, so a fast hash is safe). Each request acts with the owner's
 * access at that moment, narrowed by the token's scopes and by Restricted workspaces not
 * opened to the API; a token never exceeds its owner.
 */
import { createHash, randomBytes } from "node:crypto";
import { recordEvent } from "../audit";
import type { CurrentUser } from "../current-user";
import { prisma } from "../db";
import { isEnabled } from "../flags";
import { integrationUser } from "./actor";

export const SCOPES = {
  read: "Read workspaces, projects, tasks, comments and time",
  write: "Create and change tasks, post comments",
} as const;
export type Scope = keyof typeof SCOPES;

const MAX_TOKENS = 20;
const hash = (token: string) => createHash("sha256").update(token).digest("hex");

export async function listTokens(user: CurrentUser) {
  return prisma.apiToken.findMany({
    where: { userId: user.id, revokedAt: null },
    select: {
      id: true,
      name: true,
      prefix: true,
      scopes: true,
      expiresAt: true,
      lastUsedAt: true,
      createdAt: true,
    },
    orderBy: { createdAt: "desc" },
  });
}

export async function createToken(
  user: CurrentUser,
  input: { name: string; scopes: string[]; expiresInDays: number | null },
): Promise<{ ok: true; token: string; id: string } | { ok: false; error: string }> {
  if (user.orgRole === "GUEST") return { ok: false, error: "Guests can’t create API tokens." };
  if (!(await isEnabled(user.orgId, "api")))
    return { ok: false, error: "The API isn’t turned on for this organisation." };
  const name = input.name.trim().slice(0, 80);
  if (!name) return { ok: false, error: "Name the token after what will use it." };
  const scopes = [...new Set(input.scopes)].filter((s): s is Scope => s in SCOPES);
  if (!scopes.length) return { ok: false, error: "Pick at least one scope." };
  const days = input.expiresInDays;
  if (days !== null && ![7, 30, 90, 365].includes(days))
    return { ok: false, error: "Pick an expiry." };
  if ((await prisma.apiToken.count({ where: { userId: user.id, revokedAt: null } })) >= MAX_TOKENS)
    return { ok: false, error: `You can have up to ${MAX_TOKENS} tokens. Revoke one first.` };
  const token = `tm_${randomBytes(32).toString("base64url")}`;
  const row = await prisma.$transaction(async (tx) => {
    const created = await tx.apiToken.create({
      data: {
        orgId: user.orgId,
        userId: user.id,
        name,
        prefix: token.slice(0, 11),
        hash: hash(token),
        scopes,
        expiresAt: days ? new Date(Date.now() + days * 86_400_000) : null,
      },
    });
    await recordEvent(tx, {
      orgId: user.orgId,
      actorId: user.id,
      action: "api_token.create",
      entityType: "api_token",
      entityId: created.id,
      changes: { name, scopes, expiresAt: created.expiresAt?.toISOString() ?? null },
      source: "WEB",
    });
    return created;
  });
  return { ok: true, token, id: row.id };
}

export async function revokeToken(user: CurrentUser, id: string): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    const r = await tx.apiToken.updateMany({
      where: { id, userId: user.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (!r.count) return false;
    await recordEvent(tx, {
      orgId: user.orgId,
      actorId: user.id,
      action: "api_token.revoke",
      entityType: "api_token",
      entityId: id,
      source: "WEB",
    });
    return true;
  });
}

export type TokenAuth =
  | { ok: true; tokenId: string; scopes: Scope[]; user: CurrentUser }
  | { ok: false; status: 401 | 403; code: string; message: string };

/** Authenticate an `Authorization: Bearer tm_…` header. */
export async function authenticate(header: string | null, now = new Date()): Promise<TokenAuth> {
  const m = /^Bearer\s+(tm_[A-Za-z0-9_-]{20,})\s*$/.exec(header ?? "");
  if (!m)
    return {
      ok: false,
      status: 401,
      code: "unauthenticated",
      message: "Send a personal API token: Authorization: Bearer tm_…",
    };
  const t = await prisma.apiToken.findUnique({ where: { hash: hash(m[1]!) } });
  if (!t || t.revokedAt || (t.expiresAt && t.expiresAt <= now))
    return {
      ok: false,
      status: 401,
      code: "invalid_token",
      message: "This token is invalid, expired or revoked.",
    };
  const user = await integrationUser(t.userId, "api");
  if (!user)
    return { ok: false, status: 401, code: "invalid_token", message: "This token is invalid." };
  if (!(await isEnabled(user.orgId, "api")))
    return {
      ok: false,
      status: 403,
      code: "api_disabled",
      message: "The API isn’t turned on for this organisation.",
    };
  // At most one write a minute per token, so busy integrations don't hammer the table.
  if (!t.lastUsedAt || now.getTime() - t.lastUsedAt.getTime() > 60_000)
    await prisma.apiToken.update({ where: { id: t.id }, data: { lastUsedAt: now } });
  return { ok: true, tokenId: t.id, scopes: t.scopes as Scope[], user };
}

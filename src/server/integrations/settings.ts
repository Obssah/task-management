/**
 * Admin → Integrations (SPEC.md §10, §13.5, §2.2): feature flags for the organisation and per
 * workspace, and which integrations a Super Admin has opened in each Restricted workspace.
 */
import { recordEvent } from "../audit";
import type { CurrentUser } from "../current-user";
import { prisma } from "../db";
import { FLAGS, FLAG_KEYS, offered, orgFlags, type FlagKey } from "../flags";
import type { IntegrationKind } from "./actor";

const isAdmin = (u: CurrentUser) => u.orgRole === "ADMIN" || u.orgRole === "SUPER_ADMIN";

export const RESTRICTED_KINDS: Record<IntegrationKind, string> = {
  api: "API tokens",
  webhooks: "Webhooks",
  automations: "Automations",
  chat: "Slack and Teams",
  calendar: "Calendar feed",
};

export async function integrationSettings(user: CurrentUser) {
  const [flags, workspaces, overrides] = await Promise.all([
    orgFlags(user.orgId),
    prisma.workspace.findMany({
      where: { orgId: user.orgId, archivedAt: null },
      select: { id: true, name: true, visibility: true, integrationsAllowed: true },
      orderBy: { name: "asc" },
    }),
    prisma.featureFlag.findMany({
      where: { orgId: user.orgId, workspaceId: { not: null } },
      select: { workspaceId: true, key: true, enabled: true },
    }),
  ]);
  const superAdmin = user.orgRole === "SUPER_ADMIN";
  // Admins outside a Restricted workspace don't see it (§2.2); the Super Admin does.
  const visible = workspaces.filter(
    (w) => w.visibility !== "RESTRICTED" || superAdmin || user.actor.memberships.has(w.id),
  );
  return {
    flags,
    workspaceFlags: FLAG_KEYS.filter((k) => FLAGS[k].workspace),
    workspaces: visible.map((w) => ({
      id: w.id,
      name: w.name,
      restricted: w.visibility === "RESTRICTED",
      allowed: w.integrationsAllowed,
      overrides: Object.fromEntries(
        overrides.filter((o) => o.workspaceId === w.id).map((o) => [o.key, o.enabled]),
      ) as Partial<Record<FlagKey, boolean>>,
    })),
    canOpenRestricted: superAdmin,
  };
}

type Result = { ok: true } | { ok: false; error: string };

/** enabled: true/false sets the flag; null on a workspace removes its override (inherit). */
export async function setFlag(
  user: CurrentUser,
  key: string,
  workspaceId: string | null,
  enabled: boolean | null,
): Promise<Result> {
  if (!isAdmin(user)) return { ok: false, error: "Only Admins change features." };
  if (!(key in FLAGS)) return { ok: false, error: "Unknown feature." };
  const k = key as FlagKey;
  if (!offered().has(k)) return { ok: false, error: "This feature isn’t offered here yet." };
  if (workspaceId) {
    if (!FLAGS[k].workspace) return { ok: false, error: "This feature is organisation-wide." };
    const ws = await prisma.workspace.findFirst({
      where: { id: workspaceId, orgId: user.orgId, archivedAt: null },
      select: { visibility: true },
    });
    if (
      !ws ||
      (ws.visibility === "RESTRICTED" &&
        user.orgRole !== "SUPER_ADMIN" &&
        !user.actor.memberships.has(workspaceId))
    )
      return { ok: false, error: "This workspace doesn’t exist." };
  } else if (enabled === null) return { ok: false, error: "Choose on or off." };
  await prisma.$transaction(async (tx) => {
    if (enabled === null)
      await tx.featureFlag.deleteMany({ where: { orgId: user.orgId, workspaceId, key: k } });
    else {
      const existing = await tx.featureFlag.findFirst({
        where: { orgId: user.orgId, workspaceId, key: k },
      });
      if (existing)
        await tx.featureFlag.update({
          where: { id: existing.id },
          data: { enabled, updatedById: user.id },
        });
      else
        await tx.featureFlag.create({
          data: { orgId: user.orgId, workspaceId, key: k, enabled, updatedById: user.id },
        });
    }
    await recordEvent(tx, {
      orgId: user.orgId,
      workspaceId,
      actorId: user.id,
      action: "org.feature",
      entityType: workspaceId ? "workspace" : "organization",
      entityId: workspaceId ?? user.orgId,
      changes: { key: k, enabled },
      source: "WEB",
    });
  });
  return { ok: true };
}

/** §2.2: only the Super Admin opens a Restricted workspace to an integration. */
export async function setRestrictedAllowed(
  user: CurrentUser,
  workspaceId: string,
  kind: string,
  allowed: boolean,
): Promise<Result> {
  if (user.orgRole !== "SUPER_ADMIN")
    return { ok: false, error: "Only the Super Admin can open a Restricted workspace." };
  if (!(kind in RESTRICTED_KINDS)) return { ok: false, error: "Unknown integration." };
  const ws = await prisma.workspace.findFirst({
    where: { id: workspaceId, orgId: user.orgId, visibility: "RESTRICTED" },
  });
  if (!ws) return { ok: false, error: "This workspace doesn’t exist." };
  const next = allowed
    ? [...new Set([...ws.integrationsAllowed, kind])]
    : ws.integrationsAllowed.filter((k) => k !== kind);
  await prisma.$transaction(async (tx) => {
    await tx.workspace.update({ where: { id: ws.id }, data: { integrationsAllowed: next } });
    await recordEvent(tx, {
      orgId: user.orgId,
      workspaceId: ws.id,
      actorId: user.id,
      action: "workspace.integrations",
      entityType: "workspace",
      entityId: ws.id,
      changes: { kind, allowed },
      source: "WEB",
    });
  });
  return { ok: true };
}

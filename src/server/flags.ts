/**
 * Feature flags (SPEC.md §13.5). Release 2 features are off unless the environment offers
 * them (FEATURE_FLAGS, a comma-separated list or "*") and an Admin turns them on for the
 * organisation; a workspace setting overrides the organisation's. Flags only switch features
 * on or off: every request still goes through the policy module.
 */
import { prisma } from "./db";

export const FLAGS = {
  api: { label: "REST API and personal tokens", workspace: false },
  webhooks: { label: "Webhooks", workspace: true },
  automations: { label: "Automations", workspace: true },
  chat: { label: "Slack and Teams notifications", workspace: true },
  calendar: { label: "Calendar feed", workspace: false },
  imports: { label: "Imports (CSV, Trello, Notion)", workspace: true },
  attendance: { label: "Attendance (clock in and out at the office)", workspace: false },
} as const;
export type FlagKey = keyof typeof FLAGS;
export const FLAG_KEYS = Object.keys(FLAGS) as FlagKey[];

/** Flags this environment offers at all. */
export function offered(env = process.env.FEATURE_FLAGS ?? ""): Set<FlagKey> {
  const list = env.split(",").map((s) => s.trim());
  if (list.includes("*")) return new Set(FLAG_KEYS);
  return new Set(FLAG_KEYS.filter((k) => list.includes(k)));
}

export async function isEnabled(
  orgId: string,
  key: FlagKey,
  workspaceId?: string | null,
): Promise<boolean> {
  if (!offered().has(key)) return false;
  const rows = await prisma.featureFlag.findMany({
    where: {
      orgId,
      key,
      OR: [{ workspaceId: null }, ...(workspaceId ? [{ workspaceId }] : [])],
    },
    select: { workspaceId: true, enabled: true },
  });
  const ws = workspaceId ? rows.find((r) => r.workspaceId === workspaceId) : undefined;
  if (ws) return ws.enabled;
  return rows.find((r) => r.workspaceId === null)?.enabled ?? false;
}

/** Organisation-level state of every flag, for settings screens. */
export async function orgFlags(orgId: string) {
  const on = offered();
  const rows = await prisma.featureFlag.findMany({ where: { orgId, workspaceId: null } });
  return FLAG_KEYS.map((key) => ({
    key,
    label: FLAGS[key].label,
    offered: on.has(key),
    enabled: on.has(key) && (rows.find((r) => r.key === key)?.enabled ?? false),
  }));
}

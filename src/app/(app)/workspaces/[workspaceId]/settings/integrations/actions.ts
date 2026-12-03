"use server";

/**
 * Workspace integrations (SPEC.md §10). Each service re-checks that the caller can manage the
 * workspace, that the feature is on, and Restricted openings; all changes are audited.
 */
import { revalidatePath } from "next/cache";
import * as auto from "@/server/integrations/automations";
import * as hooks from "@/server/integrations/webhooks";
import { requireUserForAction } from "@/server/session";

type Out<T = object> = ({ ok: true } & T) | { ok: false; error: string };

async function run<T extends object>(fn: () => Promise<Out<T>>): Promise<Out<T>> {
  try {
    const r = await fn();
    if (r.ok) revalidatePath("/workspaces/[workspaceId]/settings/integrations", "page");
    return r;
  } catch {
    return { ok: false, error: "That didn’t work. Refresh the page and try again." };
  }
}

export async function createHookAction(
  workspaceId: string,
  input: { kind: string; name: string; url: string; events: string[] },
) {
  const user = await requireUserForAction();
  return run(() => hooks.createHook(user, String(workspaceId), input));
}
export async function updateHookAction(
  id: string,
  input: { name?: string; events?: string[]; active?: boolean },
) {
  const user = await requireUserForAction();
  return run(() => hooks.updateHook(user, String(id), input));
}
export async function deleteHookAction(id: string) {
  const user = await requireUserForAction();
  return run(() => hooks.deleteHook(user, String(id)));
}
export async function rotateHookSecretAction(id: string) {
  const user = await requireUserForAction();
  return run(() => hooks.rotateSecret(user, String(id)));
}
export async function testHookAction(id: string) {
  const user = await requireUserForAction();
  return run(() => hooks.sendTest(user, String(id)));
}

interface RuleInput {
  name: string;
  trigger: string;
  conditions: unknown[];
  actions: unknown[];
}
export async function createRuleAction(workspaceId: string, input: RuleInput) {
  const user = await requireUserForAction();
  return run(() => auto.createAutomation(user, String(workspaceId), input));
}
export async function updateRuleAction(id: string, input: RuleInput) {
  const user = await requireUserForAction();
  return run(() => auto.updateAutomation(user, String(id), input));
}
export async function setRuleEnabledAction(id: string, enabled: boolean) {
  const user = await requireUserForAction();
  return run(() => auto.setAutomationEnabled(user, String(id), Boolean(enabled)));
}
export async function deleteRuleAction(id: string) {
  const user = await requireUserForAction();
  return run(() => auto.deleteAutomation(user, String(id)));
}

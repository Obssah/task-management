/**
 * Automations (SPEC.md §10): workspace managers write rules; the worker runs them on events.
 *
 * - A rule acts as its owner, through the same task services, with source AUTOMATION. If the
 *   owner can no longer manage the workspace, or is deactivated, the rule doesn't run.
 * - Loops: each change made by a rule carries depth + 1; at depth 3 the chain stops and the run
 *   says so. Each rule may run at most 60 times a minute.
 * - Every run is logged once per event (unique per rule and event), so a retried relay doesn't
 *   apply a rule twice.
 */
import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { can } from "@/lib/auth/policy";
import {
  matches,
  MAX_DEPTH,
  parseRule,
  type Action,
  type Condition,
} from "@/lib/domain/automations";
import { docFromText } from "@/lib/domain/rich-text";
import { addDays } from "@/lib/domain/working-time";
import { localDate } from "@/lib/domain/timer";
import { isUuid } from "../access";
import { recordEvent } from "../audit";
import { createComment } from "../comments";
import type { CurrentUser } from "../current-user";
import { prisma } from "../db";
import { isEnabled } from "../flags";
import { getTask } from "../queries";
import { allow } from "../rate-limit";
import { withContext } from "../run-context";
import * as svc from "../tasks/service";
import { integrationAllowedIn, integrationUser } from "./actor";
import type { IntegrationPayload } from "./webhooks";

export type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };
const fail = (error: string): { ok: false; error: string } => ({ ok: false, error });
const MAX_RULES_PER_WORKSPACE = 50;

const manageCheck = (
  user: CurrentUser,
  w: { id: string; orgId: string; visibility: "PUBLIC" | "PRIVATE" | "RESTRICTED" },
) =>
  can(user.actor, "workspace.manage", {
    kind: "workspace",
    id: w.id,
    orgId: w.orgId,
    visibility: w.visibility,
  });

async function manageable(user: CurrentUser, workspaceId: string) {
  if (!isUuid(workspaceId)) return null;
  const w = await prisma.workspace.findFirst({
    where: { id: workspaceId, orgId: user.orgId, archivedAt: null },
  });
  return w && manageCheck(user, w) ? w : null;
}

async function featureOn(orgId: string, workspaceId: string) {
  return (
    (await isEnabled(orgId, "automations", workspaceId)) &&
    (await integrationAllowedIn(workspaceId, "automations"))
  );
}

/** Ids in a rule must belong to this workspace, so a rule can't point somewhere else. */
async function checkRefs(workspaceId: string, conditions: Condition[], actions: Action[]) {
  const statusIds = new Set<string>();
  const projectIds = new Set<string>();
  const userIds = new Set<string>();
  for (const c of conditions) {
    if (c.field === "status") statusIds.add(c.value);
    if (c.field === "project") projectIds.add(c.value);
    if (c.field === "assignee" && c.op !== "is_empty") userIds.add(c.value);
  }
  for (const a of actions) {
    if (a.type === "set_status") statusIds.add(a.statusId);
    if (a.type === "add_assignee") userIds.add(a.userId);
  }
  const all = [...statusIds, ...projectIds, ...userIds];
  if (all.some((id) => !isUuid(id))) return "One of the choices no longer exists.";
  const [s, p, u] = await Promise.all([
    prisma.status.count({ where: { id: { in: [...statusIds] }, workspaceId } }),
    prisma.project.count({ where: { id: { in: [...projectIds] }, workspaceId } }),
    prisma.workspaceMembership.count({
      where: { userId: { in: [...userIds] }, workspaceId, user: { deactivatedAt: null } },
    }),
  ]);
  if (s !== statusIds.size) return "Pick a status from this workspace.";
  if (p !== projectIds.size) return "Pick a project from this workspace.";
  if (u !== userIds.size) return "Pick people who are members of this workspace.";
  return null;
}

// --- management --------------------------------------------------------------------------

export async function listAutomations(user: CurrentUser, workspaceId: string) {
  const w = await manageable(user, workspaceId);
  if (!w) return null;
  const [rules, on] = await Promise.all([
    prisma.automation.findMany({
      where: { workspaceId: w.id },
      orderBy: { createdAt: "asc" },
      include: { runs: { orderBy: { createdAt: "desc" }, take: 10 } },
    }),
    featureOn(user.orgId, w.id),
  ]);
  const owners = await prisma.user.findMany({
    where: { id: { in: rules.map((r) => r.ownerId) } },
    select: { id: true, name: true },
  });
  return {
    on,
    rules: rules.map((r) => ({
      id: r.id,
      name: r.name,
      enabled: r.enabled,
      trigger: r.trigger,
      conditions: r.conditions as unknown as Condition[],
      actions: r.actions as unknown as Action[],
      owner: owners.find((o) => o.id === r.ownerId)?.name ?? "Unknown",
      runCount: r.runCount,
      lastRunAt: r.lastRunAt?.toISOString() ?? null,
      runs: r.runs.map((x) => ({
        id: x.id,
        state: x.state,
        detail: x.detail,
        taskId: x.taskId,
        at: x.createdAt.toISOString(),
      })),
    })),
  };
}

interface RuleInput {
  name: string;
  trigger: unknown;
  conditions: unknown;
  actions: unknown;
}

async function validate(workspaceId: string, input: RuleInput) {
  const name = String(input.name ?? "")
    .trim()
    .slice(0, 80);
  if (!name) return fail("Give the rule a name.");
  const rule = parseRule(input);
  if (!rule.ok) return rule;
  const bad = await checkRefs(workspaceId, rule.value.conditions, rule.value.actions);
  if (bad) return fail(bad);
  return { ok: true as const, name, rule: rule.value };
}

export async function createAutomation(
  user: CurrentUser,
  workspaceId: string,
  input: RuleInput,
): Promise<Result<{ id: string }>> {
  const w = await manageable(user, workspaceId);
  if (!w) return fail("You can’t manage this workspace.");
  if (!(await featureOn(user.orgId, w.id)))
    return fail("Automations aren’t turned on for this workspace.");
  const v = await validate(w.id, input);
  if (!v.ok) return v;
  if ((await prisma.automation.count({ where: { workspaceId: w.id } })) >= MAX_RULES_PER_WORKSPACE)
    return fail(`A workspace can have up to ${MAX_RULES_PER_WORKSPACE} rules.`);
  const created = await prisma.$transaction(async (tx) => {
    const a = await tx.automation.create({
      data: {
        orgId: user.orgId,
        workspaceId: w.id,
        ownerId: user.id,
        name: v.name,
        trigger: v.rule.trigger,
        conditions: v.rule.conditions as unknown as Prisma.InputJsonValue,
        actions: v.rule.actions as unknown as Prisma.InputJsonValue,
      },
    });
    await recordEvent(tx, {
      orgId: user.orgId,
      workspaceId: w.id,
      actorId: user.id,
      action: "automation.create",
      entityType: "automation",
      entityId: a.id,
      changes: { name: v.name, ...v.rule } as unknown as Prisma.InputJsonValue,
      source: "WEB",
    });
    return a;
  });
  return { ok: true, id: created.id };
}

async function ownRule(user: CurrentUser, id: string) {
  if (!isUuid(id)) return null;
  const a = await prisma.automation.findFirst({ where: { id, orgId: user.orgId } });
  return a && (await manageable(user, a.workspaceId)) ? a : null;
}

/**
 * Editing a rule makes the editor its owner: it will act with their access from now on, which
 * the editor sees before saving.
 */
export async function updateAutomation(
  user: CurrentUser,
  id: string,
  input: RuleInput,
): Promise<Result> {
  const a = await ownRule(user, id);
  if (!a) return fail("This rule doesn’t exist.");
  const v = await validate(a.workspaceId, input);
  if (!v.ok) return v;
  await prisma.$transaction(async (tx) => {
    await tx.automation.update({
      where: { id: a.id },
      data: {
        name: v.name,
        ownerId: user.id,
        trigger: v.rule.trigger,
        conditions: v.rule.conditions as unknown as Prisma.InputJsonValue,
        actions: v.rule.actions as unknown as Prisma.InputJsonValue,
      },
    });
    await recordEvent(tx, {
      orgId: user.orgId,
      workspaceId: a.workspaceId,
      actorId: user.id,
      action: "automation.update",
      entityType: "automation",
      entityId: a.id,
      changes: { name: v.name, ...v.rule } as unknown as Prisma.InputJsonValue,
      source: "WEB",
    });
  });
  return { ok: true };
}

export async function setAutomationEnabled(
  user: CurrentUser,
  id: string,
  enabled: boolean,
): Promise<Result> {
  const a = await ownRule(user, id);
  if (!a) return fail("This rule doesn’t exist.");
  await prisma.$transaction(async (tx) => {
    await tx.automation.update({ where: { id: a.id }, data: { enabled } });
    await recordEvent(tx, {
      orgId: user.orgId,
      workspaceId: a.workspaceId,
      actorId: user.id,
      action: enabled ? "automation.enable" : "automation.disable",
      entityType: "automation",
      entityId: a.id,
      source: "WEB",
    });
  });
  return { ok: true };
}

export async function deleteAutomation(user: CurrentUser, id: string): Promise<Result> {
  const a = await ownRule(user, id);
  if (!a) return fail("This rule doesn’t exist.");
  await prisma.$transaction(async (tx) => {
    await tx.automation.delete({ where: { id: a.id } });
    await recordEvent(tx, {
      orgId: user.orgId,
      workspaceId: a.workspaceId,
      actorId: user.id,
      action: "automation.delete",
      entityType: "automation",
      entityId: a.id,
      changes: { name: a.name },
      source: "WEB",
    });
  });
  return { ok: true };
}

// --- engine (worker) ---------------------------------------------------------------------

type RunState = "DONE" | "NO_MATCH" | "FAILED" | "LOOP_STOPPED" | "RATE_LIMITED";

/** Apply the actions one by one; stop at the first refusal and say which. */
async function apply(owner: CurrentUser, taskId: string, actions: Action[], tz: string) {
  for (const [i, a] of actions.entries()) {
    const t = await getTask(owner, taskId);
    if (!t) return `Action ${i + 1}: the task is no longer visible to the rule’s owner.`;
    let r: { ok: boolean; error?: string };
    switch (a.type) {
      case "set_status":
        if (t.statusId === a.statusId) continue;
        r = await svc.moveTask(owner, t.id, t.version, a.statusId, { reason: a.reason ?? null });
        break;
      case "set_priority":
        if (t.priority === a.priority) continue;
        r = await svc.updateTask(owner, t.id, t.version, { priority: a.priority });
        break;
      case "add_assignee": {
        const ids = t.assignees.map((p) => p.id);
        if (ids.includes(a.userId)) continue;
        r = await svc.setAssignees(
          owner,
          t.id,
          t.version,
          [...ids, a.userId],
          t.accountableId ?? a.userId,
        );
        break;
      }
      case "add_label":
        if (t.labels.some((l) => l.toLowerCase() === a.label.toLowerCase())) continue;
        r = await svc.setLabels(owner, t.id, [...t.labels, a.label]);
        break;
      case "set_due_in_days": {
        const due = addDays(localDate(new Date(), tz), a.days);
        if (t.due === due) continue;
        r = await svc.updateTask(owner, t.id, t.version, { due });
        break;
      }
      case "comment":
        r = await createComment(owner, t.id, { body: docFromText(a.text) });
        break;
    }
    if (!r.ok) return `Action ${i + 1}: ${r.error ?? "refused"}`;
  }
  return null;
}

/** Run every matching rule for one event. Returns how many runs were logged. */
export async function runAutomations(orgId: string, p: IntegrationPayload): Promise<number> {
  if (!p.workspaceId || !p.taskId) return 0;
  const rules = await prisma.automation.findMany({
    where: { orgId, workspaceId: p.workspaceId, enabled: true, trigger: p.event },
    orderBy: { createdAt: "asc" },
  });
  if (!rules.length || !(await featureOn(orgId, p.workspaceId))) return 0;
  const ws = await prisma.workspace.findUniqueOrThrow({
    where: { id: p.workspaceId },
    select: { id: true, orgId: true, visibility: true, timezone: true },
  });
  let logged = 0;
  for (const rule of rules) {
    // Claim the (rule, event) pair first: a second relay of the same event stops here.
    const runId = randomUUID();
    try {
      await prisma.automationRun.create({
        data: {
          id: runId,
          automationId: rule.id,
          eventId: p.auditId,
          taskId: p.taskId,
          depth: p.depth,
          state: "FAILED",
          detail: "Running",
        },
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") continue;
      throw e;
    }
    logged++;
    const finish = (state: RunState, detail: string | null) =>
      prisma.automationRun.update({ where: { id: runId }, data: { state, detail } });

    if (p.depth >= MAX_DEPTH) {
      await finish("LOOP_STOPPED", `Stopped: ${MAX_DEPTH} rules in a row changed this task.`);
      continue;
    }
    if (!(await allow("automation", rule.id))) {
      await finish("RATE_LIMITED", "Skipped: more than 60 runs in a minute.");
      continue;
    }
    const owner = await integrationUser(rule.ownerId, "automations");
    if (!owner || !manageCheck(owner, ws)) {
      await finish("FAILED", "The rule’s owner can no longer manage this workspace.");
      continue;
    }
    const t = await getTask(owner, p.taskId);
    if (!t) {
      await finish("NO_MATCH", "The task isn’t visible to the rule’s owner.");
      continue;
    }
    const facts = {
      priority: t.priority,
      statusId: t.statusId,
      projectId: t.projectId,
      assigneeIds: t.assignees.map((a) => a.id),
      labels: t.labels,
      title: t.title,
    };
    if (!matches(rule.conditions as unknown as Condition[], facts)) {
      await finish("NO_MATCH", null);
      continue;
    }
    let problem: string | null;
    try {
      problem = await withContext(
        { source: "AUTOMATION", depth: p.depth + 1, via: { kind: "automation", id: rule.id } },
        () => apply(owner, t.id, rule.actions as unknown as Action[], ws.timezone),
      );
    } catch (e) {
      problem = `Unexpected error: ${String(e).slice(0, 200)}`;
    }
    await prisma.$transaction([
      prisma.automationRun.update({
        where: { id: runId },
        data: { state: problem ? "FAILED" : "DONE", detail: problem },
      }),
      prisma.automation.update({
        where: { id: rule.id },
        data: { runCount: { increment: 1 }, lastRunAt: new Date() },
      }),
    ]);
  }
  return logged;
}

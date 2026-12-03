/**
 * Webhooks and Slack/Teams posts (SPEC.md §10). A workspace manager adds them; each one acts
 * with its creator's access at delivery time (§2.2): if the creator can no longer see the task,
 * or is deactivated, the delivery is skipped. URLs and signing secrets are encrypted at rest.
 *
 * Flow: an audited change writes an "integration" outbox row → the relay calls `fanOut`, which
 * records one delivery per matching webhook (unique per event, so a retried relay doesn't send
 * twice) → `deliverDue` signs and POSTs, retrying with backoff for about a day.
 */
import { randomBytes, randomUUID } from "node:crypto";
import type { HookKind, Prisma } from "@prisma/client";
import { can } from "@/lib/auth/policy";
import { sanitizeDoc } from "@/lib/domain/rich-text";
import { EVENTS, isEventName, type EventName } from "@/lib/domain/integration-events";
import { isUuid, projectWhere } from "../access";
import { taskSnapshot } from "../api/router";
import { recordEvent } from "../audit";
import { listComments } from "../comments";
import type { CurrentUser } from "../current-user";
import { prisma } from "../db";
import { isEnabled, type FlagKey } from "../flags";
import { open, seal } from "../secret-box";
import { integrationAllowedIn, integrationUser, type IntegrationKind } from "./actor";
import { checkHookUrl, signature, type Poster } from "./http";

export type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };
const fail = (error: string): { ok: false; error: string } => ({ ok: false, error });

/** Which feature flag and Restricted-workspace allowance each kind of hook needs. */
export const HOOK_FEATURE: Record<HookKind, FlagKey & IntegrationKind> = {
  WEBHOOK: "webhooks",
  SLACK: "chat",
  TEAMS: "chat",
};
const KIND_LABEL: Record<HookKind, string> = {
  WEBHOOK: "Webhook",
  SLACK: "Slack",
  TEAMS: "Teams",
};
const MAX_HOOKS_PER_WORKSPACE = 20;
/** Attempt n waits BACKOFF[n-1] before the next try: about a day in all. */
const BACKOFF_MIN = [1, 5, 15, 60, 180, 360, 720];
export const MAX_ATTEMPTS = BACKOFF_MIN.length + 1;
const DISABLE_AFTER_MS = 3 * 24 * 3600_000;
const LEASE_MS = 5 * 60_000;

async function manageable(user: CurrentUser, workspaceId: string) {
  if (!isUuid(workspaceId)) return null;
  const w = await prisma.workspace.findFirst({
    where: { id: workspaceId, orgId: user.orgId, archivedAt: null },
  });
  if (!w) return null;
  const ok = can(user.actor, "workspace.manage", {
    kind: "workspace",
    id: w.id,
    orgId: w.orgId,
    visibility: w.visibility,
  });
  return ok ? w : null;
}

async function featureOn(orgId: string, workspaceId: string, kind: HookKind) {
  const f = HOOK_FEATURE[kind];
  return (await isEnabled(orgId, f, workspaceId)) && (await integrationAllowedIn(workspaceId, f));
}

const cleanEvents = (events: unknown): EventName[] =>
  Array.isArray(events) ? [...new Set(events.map(String).filter(isEventName))] : [];

// --- management (workspace settings) ------------------------------------------------------

export async function listHooks(user: CurrentUser, workspaceId: string) {
  const w = await manageable(user, workspaceId);
  if (!w) return null;
  const [hooks, webhooksOn, chatOn] = await Promise.all([
    prisma.webhook.findMany({
      where: { workspaceId: w.id },
      orderBy: { createdAt: "asc" },
      include: { deliveries: { orderBy: { createdAt: "desc" }, take: 10 } },
    }),
    featureOn(user.orgId, w.id, "WEBHOOK"),
    featureOn(user.orgId, w.id, "SLACK"),
  ]);
  const creators = await prisma.user.findMany({
    where: { id: { in: hooks.map((h) => h.createdById) } },
    select: { id: true, name: true, deactivatedAt: true },
  });
  return {
    webhooksOn,
    chatOn,
    hooks: hooks.map((h) => {
      const c = creators.find((u) => u.id === h.createdById);
      return {
        id: h.id,
        kind: h.kind,
        name: h.name,
        host: h.urlHost,
        events: h.events,
        active: h.active,
        failingSince: h.failingSince?.toISOString() ?? null,
        createdBy: c ? { name: c.name, active: !c.deactivatedAt } : null,
        deliveries: h.deliveries.map((d) => ({
          id: d.id,
          event: d.event,
          state: d.state,
          attempts: d.attempts,
          responseStatus: d.responseStatus,
          error: d.error,
          at: (d.deliveredAt ?? d.createdAt).toISOString(),
        })),
      };
    }),
  };
}

export async function createHook(
  user: CurrentUser,
  workspaceId: string,
  input: { kind: string; name: string; url: string; events: unknown },
): Promise<Result<{ id: string; secret: string | null }>> {
  const w = await manageable(user, workspaceId);
  if (!w) return fail("You can’t manage this workspace.");
  const kind = input.kind as HookKind;
  if (!(kind in HOOK_FEATURE)) return fail("Pick a kind of integration.");
  if (!(await featureOn(user.orgId, w.id, kind)))
    return fail(`${KIND_LABEL[kind]} integrations aren’t turned on for this workspace.`);
  const name = String(input.name ?? "")
    .trim()
    .slice(0, 80);
  if (!name) return fail("Give it a name.");
  const checked = checkHookUrl(kind, String(input.url ?? ""));
  if (!checked.ok) return checked;
  const events = cleanEvents(input.events);
  if (!events.length) return fail("Pick at least one event.");
  if ((await prisma.webhook.count({ where: { workspaceId: w.id } })) >= MAX_HOOKS_PER_WORKSPACE)
    return fail(`A workspace can have up to ${MAX_HOOKS_PER_WORKSPACE}. Remove one first.`);
  // Chat apps verify nothing; only real webhooks get a signing secret.
  const secret = kind === "WEBHOOK" ? `whsec_${randomBytes(24).toString("base64url")}` : null;
  const hook = await prisma.$transaction(async (tx) => {
    const h = await tx.webhook.create({
      data: {
        orgId: user.orgId,
        workspaceId: w.id,
        createdById: user.id,
        kind,
        name,
        urlEnc: seal(checked.url),
        urlHost: checked.host,
        secretEnc: secret ? seal(secret) : null,
        events,
      },
    });
    await recordEvent(tx, {
      orgId: user.orgId,
      workspaceId: w.id,
      actorId: user.id,
      action: "webhook.create",
      entityType: "webhook",
      entityId: h.id,
      // Never the URL: it is itself a credential for Slack and Teams.
      changes: { kind, name, host: checked.host, events },
      source: "WEB",
    });
    return h;
  });
  return { ok: true, id: hook.id, secret };
}

async function ownHook(user: CurrentUser, id: string) {
  if (!isUuid(id)) return null;
  const h = await prisma.webhook.findFirst({ where: { id, orgId: user.orgId } });
  if (!h || !(await manageable(user, h.workspaceId))) return null;
  return h;
}

const auditHook = (
  tx: Prisma.TransactionClient,
  user: CurrentUser,
  h: { id: string; workspaceId: string },
  action: string,
  changes: Prisma.InputJsonValue,
) =>
  recordEvent(tx, {
    orgId: user.orgId,
    workspaceId: h.workspaceId,
    actorId: user.id,
    action,
    entityType: "webhook",
    entityId: h.id,
    changes,
    source: "WEB",
  });

export async function updateHook(
  user: CurrentUser,
  id: string,
  input: { name?: string; events?: unknown; active?: boolean },
): Promise<Result> {
  const h = await ownHook(user, id);
  if (!h) return fail("This integration doesn’t exist.");
  const data: Prisma.WebhookUpdateInput = {};
  if (input.name !== undefined) {
    const name = String(input.name).trim().slice(0, 80);
    if (!name) return fail("Give it a name.");
    data.name = name;
  }
  if (input.events !== undefined) {
    const events = cleanEvents(input.events);
    if (!events.length) return fail("Pick at least one event.");
    data.events = events;
  }
  if (input.active !== undefined) {
    data.active = Boolean(input.active);
    // Turning it back on starts a clean slate for the failure clock.
    if (data.active) data.failingSince = null;
  }
  await prisma.$transaction(async (tx) => {
    await tx.webhook.update({ where: { id: h.id }, data });
    await auditHook(tx, user, h, "webhook.update", {
      name: input.name ?? null,
      events: (data.events as string[] | undefined) ?? null,
      active: input.active ?? null,
    });
  });
  return { ok: true };
}

export async function deleteHook(user: CurrentUser, id: string): Promise<Result> {
  const h = await ownHook(user, id);
  if (!h) return fail("This integration doesn’t exist.");
  await prisma.$transaction(async (tx) => {
    await tx.webhook.delete({ where: { id: h.id } });
    await auditHook(tx, user, h, "webhook.delete", { name: h.name, kind: h.kind });
  });
  return { ok: true };
}

export async function rotateSecret(
  user: CurrentUser,
  id: string,
): Promise<Result<{ secret: string }>> {
  const h = await ownHook(user, id);
  if (!h || h.kind !== "WEBHOOK") return fail("This webhook doesn’t exist.");
  const secret = `whsec_${randomBytes(24).toString("base64url")}`;
  await prisma.$transaction(async (tx) => {
    await tx.webhook.update({ where: { id: h.id }, data: { secretEnc: seal(secret) } });
    await auditHook(tx, user, h, "webhook.rotate_secret", {});
  });
  return { ok: true, secret };
}

/** Queue a "ping" so the manager can check the receiving end. */
export async function sendTest(user: CurrentUser, id: string): Promise<Result> {
  const h = await ownHook(user, id);
  if (!h) return fail("This integration doesn’t exist.");
  if (!h.active) return fail("Turn it on first.");
  await prisma.webhookDelivery.create({
    data: {
      webhookId: h.id,
      orgId: h.orgId,
      eventId: randomUUID(),
      event: "ping",
      entityType: "webhook",
      entityId: h.id,
    },
  });
  return { ok: true };
}

// --- fan-out (worker) ---------------------------------------------------------------------

/** The "integration" outbox payload written by recordEvent. */
export interface IntegrationPayload {
  auditId: string;
  event: EventName;
  entityType: string;
  entityId: string;
  taskId: string | null;
  workspaceId: string | null;
  actorId: string | null;
  source: string;
  depth: number;
  at: string;
}

/** Record one delivery per matching hook. Idempotent per (hook, event). */
export async function fanOutHooks(orgId: string, p: IntegrationPayload): Promise<number> {
  if (!p.workspaceId) return 0;
  const hooks = await prisma.webhook.findMany({
    where: { orgId, workspaceId: p.workspaceId, active: true, events: { has: p.event } },
    select: { id: true, kind: true },
  });
  const on = new Map<HookKind, boolean>();
  const targets: string[] = [];
  for (const h of hooks) {
    if (!on.has(h.kind)) on.set(h.kind, await featureOn(orgId, p.workspaceId, h.kind));
    if (on.get(h.kind)) targets.push(h.id);
  }
  if (!targets.length) return 0;
  const r = await prisma.webhookDelivery.createMany({
    data: targets.map((webhookId) => ({
      webhookId,
      orgId,
      eventId: p.auditId,
      event: p.event,
      entityType: p.entityType,
      entityId: p.entityId,
    })),
    skipDuplicates: true,
  });
  return r.count;
}

// --- delivery (worker) --------------------------------------------------------------------

type Delivery = Prisma.WebhookDeliveryGetPayload<{ include: { webhook: true } }>;

async function taskIdOf(d: Delivery): Promise<string | null> {
  if (d.entityType === "task") return d.entityId;
  if (d.entityType === "comment")
    return (await prisma.comment.findUnique({ where: { id: d.entityId } }))?.taskId ?? null;
  if (d.entityType === "time_entry")
    return (await prisma.timeEntry.findUnique({ where: { id: d.entityId } }))?.taskId ?? null;
  return null;
}

type Built = { skip: string } | { body: unknown; text: string };

/** What the creator may see about this event, or why nothing is sent. */
async function build(d: Delivery, appUrl: string): Promise<Built> {
  const h = d.webhook;
  if (d.event === "ping")
    return {
      body: { id: d.id, event: "ping", occurredAt: d.createdAt.toISOString() },
      text: `Test message from task management: “${h.name}” is connected.`,
    };
  const creator = await integrationUser(h.createdById, HOOK_FEATURE[h.kind]);
  if (!creator) return { skip: "The person who set this up is no longer active." };
  const audit = await prisma.auditLog.findUnique({ where: { id: d.eventId } });
  const taskId = await taskIdOf(d);
  if (!audit || !taskId) return { skip: "The change no longer exists." };
  const actor = audit.actorId
    ? await prisma.user.findUnique({
        where: { id: audit.actorId },
        select: { id: true, name: true },
      })
    : null;
  const who = actor?.name ?? "An automation";
  const base = {
    id: d.id,
    event: d.event,
    occurredAt: audit.createdAt.toISOString(),
    workspaceId: h.workspaceId,
    actor: actor ? { id: actor.id, name: actor.name } : null,
    source: audit.source,
  };

  if (d.event === "task.deleted") {
    // Trashed tasks are outside taskWhere; check the project instead.
    const t = await prisma.task.findFirst({
      where: { id: taskId, project: projectWhere(creator.actor) },
      select: { id: true, title: true },
    });
    if (!t) return { skip: "Not visible to the person who set this up." };
    return {
      body: { ...base, data: { task: { id: t.id, title: t.title, deleted: true } } },
      text: `${who} moved “${t.title}” to Trash`,
    };
  }

  const task = await taskSnapshot(creator, taskId, appUrl);
  if (!task) return { skip: "Not visible to the person who set this up." };
  const link = `<${task.url}|${task.key} ${task.title}>`;
  let comment: { id: string; text: string } | undefined;
  if (d.event === "comment.created") {
    // Private manager comments reach only hooks whose creator may read them (§7.2).
    const c = await listComments(creator, taskId);
    const found = c?.threads
      .flatMap((t) => [t.root, ...t.replies])
      .find((x) => x.id === d.entityId);
    if (!found) return { skip: "Not visible to the person who set this up." };
    const clean = sanitizeDoc(found.body);
    comment = { id: found.id, text: clean.ok ? clean.text : "" };
  }
  const text: Record<EventName, string> = {
    "task.created": `${who} created ${link}`,
    "task.updated": `${who} updated ${link}`,
    "task.status_changed": `${who} moved ${link} to *${task.status.name}*`,
    "task.assigned": `${who} assigned ${link} to ${task.assignees.map((a) => a.name).join(", ") || "nobody"}`,
    "task.deleted": "",
    "task.restored": `${who} restored ${link}`,
    "comment.created": `${who} commented on ${link}`,
    "time.logged": `${who} logged time on ${link}`,
  };
  return {
    body: { ...base, data: { task, ...(comment ? { comment } : {}) } },
    text: text[d.event as EventName] ?? `${EVENTS[d.event as EventName] ?? d.event}: ${link}`,
  };
}

/** Slack uses <url|label> links; Teams takes Markdown. */
const chatBody = (kind: HookKind, text: string) =>
  kind === "TEAMS" ? { text: text.replace(/<([^|>]+)\|([^>]+)>/g, "[$2]($1)") } : { text };

export interface DeliverDeps {
  post: Poster;
  appUrl: string;
  now?: () => Date;
}

/**
 * Send due deliveries. Rows are leased in a short transaction (FOR UPDATE SKIP LOCKED, safe
 * with several workers); a worker that dies mid-send leaves the lease to expire and the row
 * is tried again. Receivers should de-duplicate on X-Webhook-Id.
 */
export async function deliverDue(deps: DeliverDeps, batch = 50): Promise<number> {
  const now = deps.now?.() ?? new Date();
  const ids = await prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM webhook_deliveries
      WHERE state = 'PENDING' AND next_attempt_at <= ${now}
      ORDER BY next_attempt_at
      LIMIT ${batch}
      FOR UPDATE SKIP LOCKED`;
    if (rows.length)
      await tx.webhookDelivery.updateMany({
        where: { id: { in: rows.map((r) => r.id) } },
        data: { attempts: { increment: 1 }, nextAttemptAt: new Date(now.getTime() + LEASE_MS) },
      });
    return rows.map((r) => r.id);
  });
  for (const id of ids) await deliverOne(id, deps, now);
  return ids.length;
}

async function deliverOne(id: string, deps: DeliverDeps, now: Date) {
  const d = await prisma.webhookDelivery.findUnique({ where: { id }, include: { webhook: true } });
  if (!d) return;
  const h = d.webhook;
  const skip = (error: string) =>
    prisma.webhookDelivery.update({ where: { id }, data: { state: "SKIPPED", error } });
  if (!h.active) return skip("The integration is turned off.");
  if (!(await featureOn(h.orgId, h.workspaceId, h.kind)))
    return skip("This integration isn’t turned on for the workspace.");
  let built: Built;
  try {
    built = await build(d, deps.appUrl);
  } catch (e) {
    built = { skip: `Couldn’t prepare the message: ${String(e).slice(0, 200)}` };
  }
  if ("skip" in built) return skip(built.skip);

  const url = open(h.urlEnc);
  const payload = JSON.stringify(h.kind === "WEBHOOK" ? built.body : chatBody(h.kind, built.text));
  const ts = Math.floor(now.getTime() / 1000);
  const headers: Record<string, string> =
    h.kind === "WEBHOOK"
      ? {
          "x-webhook-id": d.id,
          "x-webhook-event": d.event,
          "x-webhook-timestamp": String(ts),
          ...(h.secretEnc
            ? { "x-webhook-signature": signature(open(h.secretEnc), ts, payload) }
            : {}),
        }
      : {};
  const r = await deps.post(url, payload, headers);
  if (r.status !== null && r.status >= 200 && r.status < 300) {
    await prisma.$transaction([
      prisma.webhookDelivery.update({
        where: { id },
        data: { state: "SENT", responseStatus: r.status, error: null, deliveredAt: now },
      }),
      prisma.webhook.updateMany({
        where: { id: h.id, failingSince: { not: null } },
        data: { failingSince: null },
      }),
    ]);
    return;
  }
  const error = r.error ?? `HTTP ${r.status}`;
  const last = d.attempts >= MAX_ATTEMPTS;
  await prisma.webhookDelivery.update({
    where: { id },
    data: {
      state: last ? "FAILED" : "PENDING",
      responseStatus: r.status,
      error: error.slice(0, 500),
      nextAttemptAt: new Date(now.getTime() + (BACKOFF_MIN[d.attempts - 1] ?? 720) * 60_000),
    },
  });
  const failingSince = h.failingSince ?? now;
  if (!h.failingSince)
    await prisma.webhook.update({ where: { id: h.id }, data: { failingSince: now } });
  // A receiver that has been failing for three days is turned off; the manager sees why.
  if (now.getTime() - failingSince.getTime() >= DISABLE_AFTER_MS)
    await prisma.$transaction(async (tx) => {
      await tx.webhook.update({ where: { id: h.id }, data: { active: false } });
      await recordEvent(tx, {
        orgId: h.orgId,
        workspaceId: h.workspaceId,
        actorId: null,
        action: "webhook.disabled",
        entityType: "webhook",
        entityId: h.id,
        changes: { reason: "failing for 3 days", lastError: error.slice(0, 200) },
        source: "SYSTEM",
      });
    });
}

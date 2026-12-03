/**
 * Phase 8 (SPEC.md §10, §2.2): webhooks, Slack/Teams posts and automations. Deliveries act
 * with their creator's access at send time, are signed, retried and de-duplicated; rules run as
 * their owner, stop chains at depth 3 and never reach a Restricted workspace until opened.
 */
import { createHmac } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAutomation, runAutomations } from "@/server/integrations/automations";
import type { Poster, PostResult } from "@/server/integrations/http";
import { checkHookUrl, isPrivateAddress } from "@/server/integrations/http";
import { setFlag, setRestrictedAllowed } from "@/server/integrations/settings";
import {
  createHook,
  deliverDue,
  fanOutHooks,
  MAX_ATTEMPTS,
  type IntegrationPayload,
} from "@/server/integrations/webhooks";
import { createComment } from "@/server/comments";
import { docFromText } from "@/lib/domain/rich-text";
import * as svc from "@/server/tasks/service";
import { prisma, setup, type Harness } from "./collab-fixtures";

let h: Harness;
const sent: { url: string; body: string; headers: Record<string, string> }[] = [];
let answer: PostResult = { status: 200 };
const post: Poster = async (url, body, headers) => {
  sent.push({ url, body, headers });
  return answer;
};
const deps = (now = new Date()) => ({ post, appUrl: "https://app.test", now: () => now });

/** What the worker does for this org: integration rows → fan-out and rules. */
async function pump() {
  for (let round = 0; round < 10; round++) {
    const rows = await prisma.outbox.findMany({
      where: { orgId: h.orgId, topic: "integration", status: "PENDING" },
      orderBy: { createdAt: "asc" },
    });
    if (!rows.length) return;
    for (const r of rows) {
      await fanOutHooks(h.orgId, r.payload as unknown as IntegrationPayload);
      await runAutomations(h.orgId, r.payload as unknown as IntegrationPayload);
      await prisma.outbox.update({ where: { id: r.id }, data: { status: "SENT" } });
    }
  }
}
const statusId = (ws: string, name: string) =>
  Object.entries(h.ws[ws]!.status).find(([k]) => k.toLowerCase() === name.toLowerCase())![1];

beforeAll(async () => {
  h = await setup(
    { boss: { role: "SUPER_ADMIN" }, admin: { role: "ADMIN" }, lead: {}, dev: {}, out: {} },
    {
      open: { visibility: "PUBLIC", members: { lead: "MANAGER", dev: "MEMBER" } },
      secret: { visibility: "RESTRICTED", members: { lead: "MANAGER", dev: "MEMBER" } },
    },
  );
  for (const k of ["webhooks", "chat", "automations"])
    expect((await setFlag(await h.me("admin"), k, null, true)).ok).toBe(true);
  // Leftover pending rows from other suites must not be picked up by our delivery loop.
  await prisma.webhookDelivery.updateMany({
    where: { state: "PENDING" },
    data: { state: "SKIPPED" },
  });
});

afterAll(async () => {
  await h.close();
});

describe("URLs", () => {
  it("only public HTTPS, and the right host for chat", () => {
    expect(checkHookUrl("WEBHOOK", "http://example.com/x").ok).toBe(false);
    expect(checkHookUrl("WEBHOOK", "https://user:pw@example.com/x").ok).toBe(false);
    expect(checkHookUrl("WEBHOOK", "https://127.0.0.1/x").ok).toBe(false);
    expect(checkHookUrl("WEBHOOK", "https://[::1]/x").ok).toBe(false);
    expect(checkHookUrl("WEBHOOK", "https://localhost/x").ok).toBe(false);
    expect(checkHookUrl("WEBHOOK", "https://hooks.example.com/in").ok).toBe(true);
    expect(checkHookUrl("SLACK", "https://example.com/services/x").ok).toBe(false);
    expect(checkHookUrl("SLACK", "https://hooks.slack.com/services/T/B/x").ok).toBe(true);
    for (const ip of [
      "10.1.2.3",
      "172.20.0.1",
      "192.168.1.1",
      "169.254.169.254",
      "::ffff:127.0.0.1",
      "fd00::1",
    ])
      expect(isPrivateAddress(ip)).toBe(true);
    expect(isPrivateAddress("93.184.216.34")).toBe(false);
  });
});

describe("webhooks", () => {
  let hookId: string;
  let secret: string;

  it("only a workspace manager can add one; the secret is shown once and stored encrypted", async () => {
    const input = {
      kind: "WEBHOOK",
      name: "CI",
      url: "https://hooks.example.com/in",
      events: ["task.created", "task.status_changed", "comment.created"],
    };
    expect((await createHook(await h.me("dev"), h.ws.open!.id, input)).ok).toBe(false);
    const r = await createHook(await h.me("lead"), h.ws.open!.id, input);
    if (!r.ok) throw new Error(r.error);
    hookId = r.id;
    secret = r.secret!;
    const row = await prisma.webhook.findUniqueOrThrow({ where: { id: hookId } });
    expect(row.urlEnc).not.toContain("example.com");
    expect(row.secretEnc).not.toContain(secret);
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { entityId: hookId } });
    expect(JSON.stringify(audit.changes)).not.toContain("/in");
  });

  it("delivers a signed event once, even if the event is relayed twice", async () => {
    sent.length = 0;
    const taskId = await h.task("dev", "open", { title: "Ship it" });
    await pump();
    const payload = (
      await prisma.outbox.findFirstOrThrow({
        where: {
          orgId: h.orgId,
          topic: "integration",
          payload: { path: ["taskId"], equals: taskId },
        },
      })
    ).payload as unknown as IntegrationPayload;
    await fanOutHooks(h.orgId, payload); // relayed again
    expect(await deliverDue(deps())).toBe(1);
    expect(await deliverDue(deps())).toBe(0);
    const [s] = sent;
    const body = JSON.parse(s!.body);
    expect(body.event).toBe("task.created");
    expect(body.data.task.title).toBe("Ship it");
    const ts = s!.headers["x-webhook-timestamp"]!;
    const expected = "v1=" + createHmac("sha256", secret).update(`${ts}.${s!.body}`).digest("hex");
    expect(s!.headers["x-webhook-signature"]).toBe(expected);
    expect(s!.headers["x-webhook-id"]).toBe(body.id);
  });

  it("retries with backoff, then fails; three days of failures turn the hook off", async () => {
    sent.length = 0;
    answer = { status: 500 };
    await h.task("dev", "open", { title: "Retry me" });
    await pump();
    const backoffMin = [1, 5, 15, 60, 180, 360, 720];
    let now = new Date();
    for (let i = 0; i < MAX_ATTEMPTS; i++) {
      expect(await deliverDue(deps(now))).toBe(1);
      // Not due yet: nothing is sent early.
      expect(await deliverDue(deps(new Date(now.getTime() + 30_000)))).toBe(0);
      now = new Date(now.getTime() + ((backoffMin[i] ?? 0) + 1) * 60_000);
    }
    expect(await deliverDue(deps(now))).toBe(0);
    expect(sent).toHaveLength(MAX_ATTEMPTS);
    const d = await prisma.webhookDelivery.findFirstOrThrow({
      where: { webhookId: hookId },
      orderBy: { createdAt: "desc" },
    });
    expect(d.state).toBe("FAILED");
    expect(d.responseStatus).toBe(500);
    let hook = await prisma.webhook.findUniqueOrThrow({ where: { id: hookId } });
    expect(hook.failingSince).not.toBeNull();
    expect(hook.active).toBe(true);

    // Still failing three days later: turned off, with a system audit entry.
    await prisma.webhook.update({
      where: { id: hookId },
      data: { failingSince: new Date(Date.now() - 4 * 24 * 3600_000) },
    });
    await h.task("dev", "open", { title: "Retry me again" });
    await pump();
    await deliverDue(deps());
    hook = await prisma.webhook.findUniqueOrThrow({ where: { id: hookId } });
    expect(hook.active).toBe(false);
    const off = await prisma.auditLog.findFirstOrThrow({
      where: { entityId: hookId, action: "webhook.disabled" },
    });
    expect(off.source).toBe("SYSTEM");

    await prisma.webhook.update({
      where: { id: hookId },
      data: { active: true, failingSince: null },
    });
    // Anything still queued for it was from the broken period.
    await prisma.webhookDelivery.updateMany({
      where: { webhookId: hookId, state: "PENDING" },
      data: { state: "SKIPPED" },
    });
    answer = { status: 200 };
  });

  it("sends nothing the creator can't see: private manager comments are skipped", async () => {
    // The hook's creator is an assignee here, and assignees never see private manager comments.
    const taskId = await h.task("dev", "open", {
      title: "Comments",
      assigneeIds: [h.users.lead!, h.users.dev!],
    });
    await pump();
    await deliverDue(deps());
    sent.length = 0;
    const admin = await h.me("admin");
    const priv = await createComment(admin, taskId, {
      body: docFromText("Private to managers"),
      manager: { visibility: "PRIVATE" },
    });
    expect(priv.ok).toBe(true);
    const pub = await createComment(await h.me("dev"), taskId, {
      body: docFromText("Public note"),
    });
    expect(pub.ok).toBe(true);
    await pump();
    await deliverDue(deps());
    expect(sent.map((x) => JSON.parse(x.body).data.comment.text)).toEqual(["Public note"]);
    const skipped = await prisma.webhookDelivery.findFirstOrThrow({
      where: { webhookId: hookId, entityId: priv.ok ? priv.id : "" },
    });
    expect(skipped.state).toBe("SKIPPED");
    expect(JSON.stringify(skipped)).not.toContain("Private to managers");
  });

  it("stops when the creator is removed from the workspace", async () => {
    sent.length = 0;
    await prisma.workspaceMembership.deleteMany({
      where: { workspaceId: h.ws.open!.id, userId: h.users.lead },
    });
    // The open workspace is PUBLIC, so make it private to really take access away.
    await prisma.workspace.update({
      where: { id: h.ws.open!.id },
      data: { visibility: "PRIVATE" },
    });
    await h.task("dev", "open", { title: "Not for lead" });
    await pump();
    await deliverDue(deps());
    expect(sent).toHaveLength(0);
    const d = await prisma.webhookDelivery.findFirstOrThrow({
      where: { webhookId: hookId },
      orderBy: { createdAt: "desc" },
    });
    expect(d.state).toBe("SKIPPED");
    await prisma.workspace.update({ where: { id: h.ws.open!.id }, data: { visibility: "PUBLIC" } });
    await prisma.workspaceMembership.create({
      data: { orgId: h.orgId, workspaceId: h.ws.open!.id, userId: h.users.lead!, role: "MANAGER" },
    });
  });

  it("Restricted workspaces: no hooks until the Super Admin opens them", async () => {
    const input = {
      kind: "SLACK",
      name: "Board",
      url: "https://hooks.slack.com/services/T/B/x",
      events: ["task.created"],
    };
    expect((await createHook(await h.me("lead"), h.ws.secret!.id, input)).ok).toBe(false);
    await setRestrictedAllowed(await h.me("boss"), h.ws.secret!.id, "chat", true);
    const r = await createHook(await h.me("lead"), h.ws.secret!.id, input);
    expect(r.ok && r.secret).toBe(null);
    sent.length = 0;
    await h.task("dev", "secret", { title: "Board pack" });
    await pump();
    await deliverDue(deps());
    expect(sent).toHaveLength(1);
    expect(JSON.parse(sent[0]!.body).text).toMatch(
      /created <https:\/\/app\.test\/tasks\/.+\|.+ Board pack>/,
    );
    expect(sent[0]!.headers["x-webhook-signature"]).toBeUndefined();
    // Closing it again stops deliveries at once, even ones already queued.
    sent.length = 0;
    await h.task("dev", "secret", { title: "Board pack 2" });
    await pump();
    await setRestrictedAllowed(await h.me("boss"), h.ws.secret!.id, "chat", false);
    await deliverDue(deps());
    expect(sent).toHaveLength(0);
  });
});

describe("automations", () => {
  it("runs as the owner, with source AUTOMATION, when the conditions match", async () => {
    const r = await createAutomation(await h.me("lead"), h.ws.open!.id, {
      name: "Urgent goes to lead",
      trigger: "task.created",
      conditions: [{ field: "priority", op: "is", value: "URGENT" }],
      actions: [
        { type: "add_assignee", userId: h.users.lead },
        { type: "add_label", label: "hot" },
      ],
    });
    if (!r.ok) throw new Error(r.error);
    const urgent = await h.task("dev", "open", { title: "Fire", priority: "URGENT" });
    const calm = await h.task("dev", "open", { title: "Calm", priority: "LOW" });
    await pump();
    const t = await prisma.task.findUniqueOrThrow({
      where: { id: urgent },
      include: { assignees: true, labels: { include: { label: true } } },
    });
    expect(t.assignees.map((a) => a.userId)).toContain(h.users.lead);
    expect(t.labels.map((l) => l.label.name)).toEqual(["hot"]);
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { entityId: urgent, action: "task.assign" },
    });
    expect(audit.source).toBe("AUTOMATION");
    expect(audit.actorId).toBe(h.users.lead);
    const runs = await prisma.automationRun.findMany({ where: { automationId: r.id } });
    expect(runs.find((x) => x.taskId === urgent)?.state).toBe("DONE");
    expect(runs.find((x) => x.taskId === calm)?.state).toBe("NO_MATCH");
  });

  it("rules can't point outside their workspace, and a viewer can't write them", async () => {
    const bad = await createAutomation(await h.me("lead"), h.ws.open!.id, {
      name: "x",
      trigger: "task.created",
      conditions: [],
      actions: [{ type: "set_status", statusId: statusId("secret", "Done") }],
    });
    expect(bad.ok).toBe(false);
    const dev = await createAutomation(await h.me("dev"), h.ws.open!.id, {
      name: "x",
      trigger: "task.created",
      conditions: [],
      actions: [{ type: "add_label", label: "x" }],
    });
    expect(dev.ok).toBe(false);
  });

  it("a chain of rules stops at depth 3", async () => {
    const lead = await h.me("lead");
    // Two rules that keep changing priority back and forth on every update.
    for (const [from, to] of [
      ["HIGH", "LOW"],
      ["LOW", "HIGH"],
    ] as const) {
      const r = await createAutomation(lead, h.ws.open!.id, {
        name: `${from}→${to}`,
        trigger: "task.updated",
        conditions: [
          { field: "priority", op: "is", value: from },
          { field: "title", op: "contains", value: "ping-pong" },
        ],
        actions: [{ type: "set_priority", priority: to }],
      });
      if (!r.ok) throw new Error(r.error);
    }
    const id = await h.task("dev", "open", { title: "ping-pong", priority: "MEDIUM" });
    const t = await prisma.task.findUniqueOrThrow({ where: { id } });
    expect((await svc.updateTask(await h.me("dev"), id, t.version, { priority: "HIGH" })).ok).toBe(
      true,
    );
    await pump();
    const runs = await prisma.automationRun.findMany({
      where: { taskId: id },
      orderBy: { createdAt: "asc" },
    });
    // Each rule sees the task as it is now, so both can fire on one event; the chain is
    // still finite because nothing runs at depth 3.
    expect(runs.some((r) => r.state === "DONE")).toBe(true);
    expect(runs.filter((r) => r.state === "DONE").every((r) => r.depth < 3)).toBe(true);
    expect(runs.filter((r) => r.depth >= 3).every((r) => r.state === "LOOP_STOPPED")).toBe(true);
    expect(runs.some((r) => r.state === "LOOP_STOPPED")).toBe(true);
    expect(
      await prisma.outbox.count({
        where: { orgId: h.orgId, topic: "integration", status: "PENDING" },
      }),
    ).toBe(0);
  });

  it("an owner who loses manager rights stops their rules", async () => {
    const r = await createAutomation(await h.me("lead"), h.ws.open!.id, {
      name: "Comment on create",
      trigger: "task.created",
      conditions: [{ field: "title", op: "contains", value: "demoted" }],
      actions: [{ type: "comment", text: "Thanks!" }],
    });
    if (!r.ok) throw new Error(r.error);
    await prisma.workspaceMembership.updateMany({
      where: { workspaceId: h.ws.open!.id, userId: h.users.lead },
      data: { role: "MEMBER" },
    });
    await h.task("dev", "open", { title: "demoted" });
    await pump();
    const run = await prisma.automationRun.findFirstOrThrow({ where: { automationId: r.id } });
    expect(run.state).toBe("FAILED");
    expect(run.detail).toMatch(/can no longer manage/);
    await prisma.workspaceMembership.updateMany({
      where: { workspaceId: h.ws.open!.id, userId: h.users.lead },
      data: { role: "MANAGER" },
    });
  });
});

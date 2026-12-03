/**
 * Phase 8 (SPEC.md §10, §2.2): the REST API with personal tokens. A token never exceeds its
 * owner; invisible looks like missing; Restricted workspaces only where a Super Admin opened
 * them; idempotent writes; audited with source API.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { handleApi, type ApiResponse } from "@/server/api/router";
import { deactivateUser } from "@/server/admin";
import { createToken, revokeToken } from "@/server/integrations/tokens";
import { setFlag, setRestrictedAllowed } from "@/server/integrations/settings";
import { prisma, setup, type Harness } from "./collab-fixtures";

// Response bodies are checked field by field, so a loose shape keeps the assertions readable.
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- test-only JSON access
type Json = any;

let h: Harness;
const tokens: Record<string, string> = {};

async function call(
  token: string | null,
  method: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<ApiResponse & { json: Json }> {
  const [p, q = ""] = path.split("?");
  const res = await handleApi({
    method,
    path: p!.split("/").filter(Boolean),
    query: new URLSearchParams(q),
    headers: new Headers({ ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers }),
    body: body ?? null,
    appUrl: "https://app.test",
  });
  return { ...res, json: res.body as Json };
}

async function token(who: string, scopes: string[]) {
  const r = await createToken(await h.me(who), {
    name: `${who} ${scopes.join("+")}`,
    scopes,
    expiresInDays: 30,
  });
  if (!r.ok) throw new Error(r.error);
  return r.token;
}

beforeAll(async () => {
  process.env.FEATURE_FLAGS = "*";
  h = await setup(
    {
      boss: { role: "SUPER_ADMIN" },
      admin: { role: "ADMIN" },
      dev: {},
      other: {},
    },
    {
      open: { visibility: "PUBLIC", members: { dev: "MANAGER", other: "MEMBER" } },
      secret: { visibility: "RESTRICTED", members: { dev: "MEMBER", boss: "MANAGER" } },
    },
  );
  // Off until an Admin turns it on (§13.5).
  expect(
    (await createToken(await h.me("dev"), { name: "x", scopes: ["read"], expiresInDays: 7 })).ok,
  ).toBe(false);
  expect((await setFlag(await h.me("admin"), "api", null, true)).ok).toBe(true);
  tokens.read = await token("dev", ["read"]);
  tokens.write = await token("dev", ["read", "write"]);
  tokens.other = await token("other", ["read", "write"]);
});

afterAll(async () => {
  await h.close();
});

describe("authentication and scopes", () => {
  it("refuses missing, malformed and unknown tokens", async () => {
    expect((await call(null, "GET", "me")).status).toBe(401);
    expect((await call("nope", "GET", "me")).status).toBe(401);
    const r = await call("tm_" + "x".repeat(43), "GET", "me");
    expect(r.status).toBe(401);
    expect(r.json.error.code).toBe("invalid_token");
  });

  it("a read token can read but not write", async () => {
    const me = await call(tokens.read!, "GET", "me");
    expect(me.status).toBe(200);
    expect(me.json.scopes).toEqual(["read"]);
    const w = await call(tokens.read!, "POST", "tasks", {
      projectId: h.ws.open!.projectId,
      title: "x",
    });
    expect(w.status).toBe(403);
    expect(w.json.error.code).toBe("insufficient_scope");
  });

  it("unknown paths are 404 and wrong methods 405; the OpenAPI document is public", async () => {
    expect((await call(tokens.read!, "GET", "nothing")).status).toBe(404);
    expect((await call(tokens.read!, "PUT", "tasks")).status).toBe(405);
    const doc = await call(null, "GET", "openapi.json");
    expect(doc.status).toBe(200);
    expect(doc.json.openapi).toBe("3.1.0");
  });

  it("turning the API off stops every token", async () => {
    await setFlag(await h.me("admin"), "api", null, false);
    const r = await call(tokens.read!, "GET", "me");
    expect(r.status).toBe(403);
    expect(r.json.error.code).toBe("api_disabled");
    await setFlag(await h.me("admin"), "api", null, true);
  });
});

describe("access never exceeds the owner (§2.2)", () => {
  let secretTask: string;
  beforeAll(async () => {
    secretTask = await h.task("dev", "secret", { title: "Board pack" });
  });

  it("a Restricted workspace is invisible to the API until the Super Admin opens it", async () => {
    const ws = await call(tokens.read!, "GET", "workspaces");
    expect(ws.json.data.map((w: { name: string }) => w.name)).toEqual(["open"]);
    expect((await call(tokens.read!, "GET", `tasks/${secretTask}`)).status).toBe(404);
    const list = await call(tokens.read!, "GET", "tasks?limit=100");
    expect(list.json.data.some((t: { id: string }) => t.id === secretTask)).toBe(false);

    expect((await setRestrictedAllowed(await h.me("admin"), h.ws.secret!.id, "api", true)).ok).toBe(
      false,
    );
    expect((await setRestrictedAllowed(await h.me("boss"), h.ws.secret!.id, "api", true)).ok).toBe(
      true,
    );
    const now = await call(tokens.read!, "GET", `tasks/${secretTask}`);
    expect(now.status).toBe(200);
    expect(now.json.data.title).toBe("Board pack");
    // Opened to the API, still only for members: someone else's token sees nothing.
    expect((await call(tokens.other!, "GET", `tasks/${secretTask}`)).status).toBe(404);
    await setRestrictedAllowed(await h.me("boss"), h.ws.secret!.id, "api", false);
  });

  it("invisible and missing answer the same, malformed ids too", async () => {
    const a = await call(tokens.other!, "GET", `tasks/${secretTask}`);
    const b = await call(tokens.other!, "GET", "tasks/00000000-0000-4000-8000-000000000000");
    const c = await call(tokens.other!, "GET", "tasks/not-an-id");
    expect([a.status, b.status, c.status]).toEqual([404, 404, 404]);
    expect(a.json).toEqual(b.json);
    expect(b.json).toEqual(c.json);
  });
});

describe("writes", () => {
  it("creates a task, audited with source API and the token", async () => {
    const r = await call(tokens.write!, "POST", "tasks", {
      projectId: h.ws.open!.projectId,
      title: "From the API",
      description: "Line one\nLine two",
      priority: "HIGH",
      due: "2026-12-31",
      assigneeIds: [h.users.other],
    });
    expect(r.status).toBe(201);
    expect(r.json.data).toMatchObject({
      title: "From the API",
      priority: "HIGH",
      due: "2026-12-31",
    });
    expect(r.json.data.assignees.map((a: { id: string }) => a.id)).toEqual([h.users.other]);
    const audit = await prisma.auditLog.findFirst({
      where: { entityId: r.json.data.id, action: "task.create" },
    });
    expect(audit?.source).toBe("API");
    expect((audit?.changes as { via?: { kind: string } }).via?.kind).toBe("token");
    // …and it is offered to webhooks and automations.
    const out = await prisma.outbox.findFirst({
      where: { topic: "integration", payload: { path: ["auditId"], equals: audit!.id } },
    });
    expect((out?.payload as { event: string }).event).toBe("task.created");
  });

  it("unknown fields and bad values are refused before anything changes", async () => {
    const a = await call(tokens.write!, "POST", "tasks", {
      projectId: h.ws.open!.projectId,
      title: "x",
      colour: "red",
    });
    expect(a.status).toBe(422);
    expect(a.json.error.code).toBe("unknown_field");
    const b = await call(tokens.write!, "POST", "tasks", {
      projectId: h.ws.open!.projectId,
      title: "x",
      priority: "SOON",
    });
    expect(b.json.error.field).toBe("priority");
  });

  it("an Idempotency-Key replays the first response instead of creating twice", async () => {
    const body = { projectId: h.ws.open!.projectId, title: "Once only" };
    const headers = { "idempotency-key": "abc-123" };
    const first = await call(tokens.write!, "POST", "tasks", body, headers);
    const again = await call(tokens.write!, "POST", "tasks", body, headers);
    expect(again.status).toBe(201);
    expect(again.headers?.["Idempotent-Replayed"]).toBe("true");
    expect(again.json.data.id).toBe(first.json.data.id);
    expect(
      await prisma.task.count({ where: { title: "Once only", projectId: h.ws.open!.projectId } }),
    ).toBe(1);
    const other = await call(
      tokens.write!,
      "POST",
      "tasks",
      { ...body, title: "Different" },
      headers,
    );
    expect(other.status).toBe(422);
    expect(other.json.error.code).toBe("idempotency_key_reused");
  });

  it("follows versions and workflow rules", async () => {
    const id = await h.task("dev", "open");
    const t = (await call(tokens.write!, "GET", `tasks/${id}`)).json.data;
    const ok = await call(tokens.write!, "PATCH", `tasks/${id}`, {
      version: t.version,
      title: "Renamed",
    });
    expect(ok.status).toBe(200);
    expect(ok.json.data.title).toBe("Renamed");
    const stale = await call(tokens.write!, "PATCH", `tasks/${id}`, {
      version: t.version,
      title: "Old",
    });
    expect(stale.status).toBe(409);
    const statuses = (await call(tokens.write!, "GET", `workspaces/${h.ws.open!.id}/statuses`)).json
      .data;
    const blocked = statuses.find((s: { name: string }) => s.name === "Blocked").id;
    const noReason = await call(tokens.write!, "PATCH", `tasks/${id}`, { statusId: blocked });
    expect(noReason.status).toBe(422);
    const withReason = await call(tokens.write!, "PATCH", `tasks/${id}`, {
      statusId: blocked,
      reason: "Waiting on legal",
    });
    expect(withReason.json.data.status.name).toBe("Blocked");
  });

  it("someone who can only view can't change, and gets 403 rather than 404", async () => {
    const id = await h.task("dev", "open");
    await prisma.workspaceMembership.updateMany({
      where: { workspaceId: h.ws.open!.id, userId: h.users.other },
      data: { role: "VIEWER" },
    });
    try {
      expect((await call(tokens.other!, "GET", `tasks/${id}`)).status).toBe(200);
      const r = await call(tokens.other!, "DELETE", `tasks/${id}`);
      expect(r.status).toBe(403);
      expect(await prisma.task.count({ where: { id, deletedAt: null } })).toBe(1);
    } finally {
      await prisma.workspaceMembership.updateMany({
        where: { workspaceId: h.ws.open!.id, userId: h.users.other },
        data: { role: "MEMBER" },
      });
    }
  });
});

describe("pages and filters", () => {
  it("pages with a cursor through every task, once each", async () => {
    for (let i = 0; i < 5; i++) await h.task("dev", "open", { title: `page-${i}` });
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const r: ApiResponse & { json: Json } = await call(
        tokens.read!,
        "GET",
        `tasks?projectId=${h.ws.open!.projectId}&limit=2${cursor ? `&cursor=${cursor}` : ""}`,
      );
      expect(r.status).toBe(200);
      seen.push(...r.json.data.map((t: { id: string }) => t.id));
      cursor = r.json.nextCursor;
    } while (cursor);
    expect(new Set(seen).size).toBe(seen.length);
    expect(seen.length).toBe(
      await prisma.task.count({ where: { projectId: h.ws.open!.projectId, deletedAt: null } }),
    );
    expect((await call(tokens.read!, "GET", "tasks?cursor=zzz")).status).toBe(400);
  });
});

describe("revocation", () => {
  it("revoked tokens and deactivated owners stop working at once", async () => {
    const t = await token("other", ["read"]);
    const row = await prisma.apiToken.findFirstOrThrow({
      where: { userId: h.users.other, revokedAt: null },
      orderBy: { createdAt: "desc" },
    });
    expect((await call(t, "GET", "me")).status).toBe(200);
    expect(await revokeToken(await h.me("other"), row.id)).toBe(true);
    expect((await call(t, "GET", "me")).status).toBe(401);
    expect((await call(tokens.other!, "GET", "me")).status).toBe(200);
    expect((await deactivateUser(await h.me("admin"), h.users.other!)).ok).toBe(true);
    expect((await call(tokens.other!, "GET", "me")).status).toBe(401);
    expect(await prisma.apiToken.count({ where: { userId: h.users.other, revokedAt: null } })).toBe(
      0,
    );
  });
});

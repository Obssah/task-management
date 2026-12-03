/**
 * REST API v1 (SPEC.md §10). Framework-free so it can be tested without Next.js: the route
 * file turns a Request into an ApiRequest and back.
 *
 * - Authentication: personal tokens (`Authorization: Bearer tm_…`), scopes read and write.
 * - Every call runs with the token owner's access at that moment, through the same services
 *   and filters as the app; anything the owner can't see is 404, identical to missing (§2.2).
 * - Writes accept an `Idempotency-Key`; the first response is replayed for 24 hours.
 * - Changes are audited with source API and the token id.
 */
import { createHash } from "node:crypto";
import { Prisma, type Priority } from "@prisma/client";
import { docFromText, sanitizeDoc } from "@/lib/domain/rich-text";
import { STATUS_CATEGORIES, type StatusCategory } from "@/lib/domain/workflow";
import { isUuid, projectWhere, taskWhere, workspaceWhere } from "../access";
import { listComments, createComment } from "../comments";
import type { CurrentUser } from "../current-user";
import { prisma } from "../db";
import { authenticate, type Scope } from "../integrations/tokens";
import { getTask, listTasksPage } from "../queries";
import { allow } from "../rate-limit";
import { withContext } from "../run-context";
import * as svc from "../tasks/service";
import { openApiDocument } from "./openapi";

export const API_VERSION = "2026-12-19";

export interface ApiRequest {
  method: string;
  /** Path after /api/v1, split: ["tasks", "<id>", "comments"]. */
  path: string[];
  query: URLSearchParams;
  headers: Headers;
  body: unknown;
  appUrl: string;
}

export interface ApiResponse {
  status: number;
  body: unknown;
  headers?: Record<string, string>;
}

class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly extra: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

const fail = (status: number, code: string, message: string, extra = {}): never => {
  throw new ApiError(status, code, message, extra);
};
const notFound = () => fail(404, "not_found", "Not found.");

interface Ctx {
  user: CurrentUser;
  scopes: Scope[];
  tokenId: string;
  req: ApiRequest;
}

type Handler = (ctx: Ctx, params: string[]) => Promise<ApiResponse>;
interface Route {
  method: string;
  pattern: string[];
  scope: Scope;
  handler: Handler;
}

// --- representations ---------------------------------------------------------------------

type Listed = Awaited<ReturnType<typeof listTasksPage>>["tasks"][number];

function taskOut(t: Listed, appUrl: string) {
  return {
    id: t.id,
    key: t.key,
    title: t.title,
    description: t.description,
    status: { id: t.statusId, name: t.status, category: t.statusCategory },
    priority: t.priority,
    due: t.due,
    dueAt: t.dueAt,
    startDate: t.startDate,
    estimateMinutes: t.estimateMin,
    loggedMinutes: t.loggedMin,
    progress: t.progress,
    assignees: t.assignees.map((a) => ({ id: a.id, name: a.name })),
    accountableId: t.accountableId,
    labels: t.labels,
    parentId: t.parentId,
    projectId: t.projectId,
    workspaceId: t.workspaceId,
    version: t.version,
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
    completedAt: t.completedAt,
    url: `${appUrl}/tasks/${t.id}`,
  };
}

/** A task as `user` sees it right now, or null when it doesn't exist or is invisible. */
async function visibleTask(user: CurrentUser, id: string) {
  if (!isUuid(id)) return null;
  const row = await prisma.task.findFirst({
    where: { id, ...taskWhere(user.actor) },
    select: { id: true, createdAt: true, updatedAt: true, completedAt: true, dueAt: true },
  });
  const view = row ? await getTask(user, id) : null;
  if (!row || !view) return null;
  return {
    ...view,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    completedAt: row.completedAt?.toISOString() ?? null,
    dueAt: row.dueAt?.toISOString() ?? null,
  };
}

async function loadTask(ctx: Ctx, id: string) {
  return (await visibleTask(ctx.user, id)) ?? notFound();
}

/** The API's task representation, for webhook payloads (same shape as GET /tasks/{id}). */
export async function taskSnapshot(user: CurrentUser, id: string, appUrl: string) {
  const t = await visibleTask(user, id);
  return t ? taskOut(t, appUrl) : null;
}

// --- input checking ------------------------------------------------------------------------

const PRIORITIES: Priority[] = ["URGENT", "HIGH", "MEDIUM", "LOW"];
type Obj = Record<string, unknown>;

function bodyObject(req: ApiRequest): Obj {
  if (!req.body || typeof req.body !== "object" || Array.isArray(req.body))
    return fail(400, "invalid_body", "Send a JSON object.");
  return req.body as Obj;
}

function str(o: Obj, k: string, opts: { required?: boolean; max?: number } = {}) {
  const v = o[k];
  if (v === undefined) {
    if (opts.required) fail(422, "invalid_field", `"${k}" is required.`, { field: k });
    return undefined;
  }
  if (typeof v !== "string")
    return fail(422, "invalid_field", `"${k}" must be a string.`, { field: k });
  if (opts.max && v.length > opts.max)
    fail(422, "invalid_field", `"${k}" is longer than ${opts.max} characters.`, { field: k });
  return v;
}

function nullableDate(o: Obj, k: string) {
  const v = o[k];
  if (v === undefined) return undefined;
  if (v === null) return null;
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(v)))
    return fail(422, "invalid_field", `"${k}" must be a date (YYYY-MM-DD) or null.`, { field: k });
  return v;
}

function ids(o: Obj, k: string) {
  const v = o[k];
  if (v === undefined) return undefined;
  if (!Array.isArray(v) || !v.every((x) => typeof x === "string" && isUuid(x)) || v.length > 20)
    return fail(422, "invalid_field", `"${k}" must be a list of up to 20 ids.`, { field: k });
  return v as string[];
}

function expectOnly(o: Obj, allowed: string[]) {
  const extra = Object.keys(o).filter((k) => !allowed.includes(k));
  if (extra.length)
    fail(422, "unknown_field", `Unknown field: ${extra.join(", ")}.`, { fields: extra });
}

/** Map a service result to the API: refusals keep their meaning, never more detail. */
function check<T extends { ok: boolean }>(r: T): Extract<T, { ok: true }> {
  if (r.ok) return r as Extract<T, { ok: true }>;
  const e = r as unknown as { error: string; code?: string; current?: unknown };
  switch (e.code) {
    case "NOT_FOUND":
      return notFound();
    case "FORBIDDEN":
      return fail(403, "forbidden", e.error);
    case "CONFLICT":
      return fail(409, "version_conflict", e.error, { current: e.current ?? null });
    default:
      return fail(422, e.code === "RULE" ? "rule" : "invalid", e.error);
  }
}

function cursorOf(c: { at: Date; id: string } | null) {
  return c ? Buffer.from(`${c.at.toISOString()}|${c.id}`).toString("base64url") : null;
}
function parseCursor(s: string | null) {
  if (!s) return undefined;
  const [at, id] = Buffer.from(s, "base64url").toString("utf8").split("|");
  const d = at ? new Date(at) : null;
  if (!d || Number.isNaN(d.getTime()) || !id || !isUuid(id))
    return fail(400, "invalid_cursor", "This cursor is not valid.");
  return { at: d, id };
}

const ok = (body: unknown, status = 200): ApiResponse => ({ status, body });

// --- handlers --------------------------------------------------------------------------------

const routes: Route[] = [
  {
    method: "GET",
    pattern: ["me"],
    scope: "read",
    handler: async ({ user, scopes }) =>
      ok({
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.orgRole,
        timezone: user.timezone,
        scopes,
      }),
  },
  {
    method: "GET",
    pattern: ["workspaces"],
    scope: "read",
    handler: async ({ user }) => {
      const rows = await prisma.workspace.findMany({
        where: workspaceWhere(user.actor),
        select: { id: true, name: true, visibility: true, timezone: true },
        orderBy: { name: "asc" },
      });
      return ok({
        data: rows.map((w) => ({ ...w, role: user.actor.memberships.get(w.id) ?? null })),
      });
    },
  },
  {
    method: "GET",
    pattern: ["workspaces", ":id", "statuses"],
    scope: "read",
    handler: async ({ user }, [id]) => {
      if (!isUuid(id!)) return notFound();
      const ws = await prisma.workspace.findFirst({ where: { id, ...workspaceWhere(user.actor) } });
      if (!ws) return notFound();
      const rows = await prisma.status.findMany({
        where: { workspaceId: ws.id },
        select: { id: true, name: true, category: true, position: true },
        orderBy: { position: "asc" },
      });
      return ok({ data: rows });
    },
  },
  {
    method: "GET",
    pattern: ["projects"],
    scope: "read",
    handler: async ({ user, req }) => {
      const ws = req.query.get("workspaceId");
      if (ws && !isUuid(ws)) return ok({ data: [] });
      const rows = await prisma.project.findMany({
        where: { ...projectWhere(user.actor), ...(ws ? { workspaceId: ws } : {}) },
        select: { id: true, name: true, key: true, workspaceId: true },
        orderBy: { name: "asc" },
      });
      return ok({ data: rows });
    },
  },
  {
    method: "GET",
    pattern: ["tasks"],
    scope: "read",
    handler: async ({ user, req }) => {
      const q = req.query;
      const limit = Math.min(100, Math.max(1, Number(q.get("limit") ?? 50) || 50));
      const status = q.get("status");
      if (status && !STATUS_CATEGORIES.includes(status as StatusCategory))
        fail(400, "invalid_query", `status must be one of ${STATUS_CATEGORIES.join(", ")}.`);
      const since = q.get("updatedSince");
      const sinceDate = since ? new Date(since) : undefined;
      if (sinceDate && Number.isNaN(sinceDate.getTime()))
        fail(400, "invalid_query", "updatedSince must be an ISO date-time.");
      const idParam = (k: string) => {
        const v = q.get(k);
        if (v && !isUuid(v)) fail(400, "invalid_query", `${k} must be an id.`);
        return v ?? undefined;
      };
      const page = await listTasksPage(user, {
        workspaceId: idParam("workspaceId"),
        projectId: idParam("projectId"),
        assigneeId: q.get("assigneeId") === "me" ? user.id : idParam("assigneeId"),
        statusCategory: (status as StatusCategory) ?? undefined,
        updatedSince: sinceDate,
        cursor: parseCursor(q.get("cursor")),
        limit,
      });
      return ok({
        data: page.tasks.map((t) => taskOut(t, req.appUrl)),
        nextCursor: cursorOf(page.next),
      });
    },
  },
  {
    method: "POST",
    pattern: ["tasks"],
    scope: "write",
    handler: async (ctx) => {
      const o = bodyObject(ctx.req);
      expectOnly(o, [
        "projectId",
        "title",
        "description",
        "priority",
        "due",
        "assigneeIds",
        "statusId",
        "estimateMinutes",
        "parentId",
      ]);
      const projectId = str(o, "projectId", { required: true })!;
      const priority = str(o, "priority");
      if (priority && !PRIORITIES.includes(priority as Priority))
        fail(422, "invalid_field", `"priority" must be one of ${PRIORITIES.join(", ")}.`, {
          field: "priority",
        });
      const est = o.estimateMinutes;
      if (
        est !== undefined &&
        est !== null &&
        (typeof est !== "number" || !Number.isInteger(est) || est < 0)
      )
        fail(422, "invalid_field", `"estimateMinutes" must be a whole number of minutes.`, {
          field: "estimateMinutes",
        });
      const description = str(o, "description", { max: 100_000 });
      const statusId = str(o, "statusId");
      const parentId = str(o, "parentId");
      const r = check(
        await svc.createTask(ctx.user, {
          projectId,
          title: str(o, "title", { required: true, max: 500 })!,
          priority: priority as Priority | undefined,
          due: nullableDate(o, "due"),
          assigneeIds: ids(o, "assigneeIds"),
          statusId: statusId ?? null,
          parentId: parentId ?? null,
          estimateMin: (est as number | null | undefined) ?? null,
          description: description ? docFromText(description) : undefined,
        }),
      );
      return ok({ data: taskOut(await loadTask(ctx, r.id), ctx.req.appUrl) }, 201);
    },
  },
  {
    method: "GET",
    pattern: ["tasks", ":id"],
    scope: "read",
    handler: async (ctx, [id]) => ok({ data: taskOut(await loadTask(ctx, id!), ctx.req.appUrl) }),
  },
  {
    method: "PATCH",
    pattern: ["tasks", ":id"],
    scope: "write",
    handler: async (ctx, [id]) => {
      const o = bodyObject(ctx.req);
      expectOnly(o, [
        "version",
        "title",
        "description",
        "priority",
        "due",
        "estimateMinutes",
        "statusId",
        "assigneeIds",
        "accountableId",
        "labels",
        "reason",
      ]);
      const t = await loadTask(ctx, id!);
      // Optimistic concurrency (§4.3): send the version you read; omit it to accept the latest.
      let version = t.version;
      if (o.version !== undefined) {
        if (typeof o.version !== "number" || !Number.isInteger(o.version))
          fail(422, "invalid_field", `"version" must be a whole number.`, { field: "version" });
        version = o.version as number;
      }
      const patch: svc.FieldPatch = {};
      const title = str(o, "title", { max: 500 });
      if (title !== undefined) patch.title = title;
      const description = str(o, "description", { max: 100_000 });
      if (description !== undefined) patch.description = docFromText(description);
      const priority = str(o, "priority");
      if (priority !== undefined) {
        if (!PRIORITIES.includes(priority as Priority))
          fail(422, "invalid_field", `"priority" must be one of ${PRIORITIES.join(", ")}.`, {
            field: "priority",
          });
        patch.priority = priority as Priority;
      }
      const due = nullableDate(o, "due");
      if (due !== undefined) patch.due = due;
      if (o.estimateMinutes !== undefined) {
        const e = o.estimateMinutes;
        if (e !== null && (typeof e !== "number" || !Number.isInteger(e) || e < 0))
          fail(
            422,
            "invalid_field",
            `"estimateMinutes" must be a whole number of minutes or null.`,
            { field: "estimateMinutes" },
          );
        patch.estimateMin = e as number | null;
      }
      if (Object.keys(patch).length)
        version = check(await svc.updateTask(ctx.user, t.id, version, patch)).version;
      const assigneeIds = ids(o, "assigneeIds");
      if (assigneeIds !== undefined) {
        const acc = o.accountableId === undefined ? (assigneeIds[0] ?? null) : o.accountableId;
        if (acc !== null && (typeof acc !== "string" || !assigneeIds.includes(acc)))
          fail(422, "invalid_field", `"accountableId" must be one of the assignees.`, {
            field: "accountableId",
          });
        version = check(
          await svc.setAssignees(ctx.user, t.id, version, assigneeIds, acc as string | null),
        ).version;
      }
      const labels = o.labels;
      if (labels !== undefined) {
        if (
          !Array.isArray(labels) ||
          !labels.every((l) => typeof l === "string") ||
          labels.length > 20
        )
          fail(422, "invalid_field", `"labels" must be a list of up to 20 names.`, {
            field: "labels",
          });
        version = check(await svc.setLabels(ctx.user, t.id, labels as string[])).version;
      }
      const statusId = str(o, "statusId");
      if (statusId !== undefined && statusId !== t.statusId) {
        const reason = str(o, "reason", { max: 2000 });
        version = check(
          await svc.moveTask(ctx.user, t.id, version, statusId, { reason: reason ?? null }),
        ).version;
      }
      void version;
      return ok({ data: taskOut(await loadTask(ctx, t.id), ctx.req.appUrl) });
    },
  },
  {
    method: "DELETE",
    pattern: ["tasks", ":id"],
    scope: "write",
    handler: async (ctx, [id]) => {
      const t = await loadTask(ctx, id!);
      const r = check(await svc.trashTask(ctx.user, t.id));
      return ok({ data: { id: t.id, trashed: r.count } });
    },
  },
  {
    method: "GET",
    pattern: ["tasks", ":id", "comments"],
    scope: "read",
    handler: async (ctx, [id]) => {
      if (!isUuid(id!)) return notFound();
      const c = await listComments(ctx.user, id!);
      if (!c) return notFound();
      const flat = c.threads.flatMap((th) => [th.root, ...th.replies]);
      return ok({
        data: flat.map((x) => ({
          id: x.id,
          parentId: x.parentId,
          author: { id: x.author.id, name: x.author.name },
          kind: x.kind,
          visibility: x.visibility,
          text: sanitizeDoc(x.body).ok ? (sanitizeDoc(x.body) as { text: string }).text : "",
          createdAt: x.createdAt,
          editedAt: x.editedAt,
          resolvedAt: x.resolvedAt,
        })),
      });
    },
  },
  {
    method: "POST",
    pattern: ["tasks", ":id", "comments"],
    scope: "write",
    handler: async (ctx, [id]) => {
      if (!isUuid(id!)) return notFound();
      const o = bodyObject(ctx.req);
      expectOnly(o, ["text", "parentId"]);
      const text = str(o, "text", { required: true, max: 20_000 })!;
      const parentId = str(o, "parentId");
      const r = check(
        await createComment(ctx.user, id!, { body: docFromText(text), parentId: parentId ?? null }),
      );
      return ok({ data: { id: r.id } }, 201);
    },
  },
  {
    method: "GET",
    pattern: ["tasks", ":id", "time-entries"],
    scope: "read",
    handler: async (ctx, [id]) => {
      const t = await loadTask(ctx, id!);
      const rows = await prisma.timeEntry.findMany({
        where: { taskId: t.id, deletedAt: null, state: { not: "REJECTED" } },
        select: {
          id: true,
          userId: true,
          startedAt: true,
          endedAt: true,
          source: true,
          state: true,
          note: true,
        },
        orderBy: { startedAt: "desc" },
        take: 500,
      });
      return ok({
        data: rows.map((e) => ({
          ...e,
          startedAt: e.startedAt.toISOString(),
          endedAt: e.endedAt?.toISOString() ?? null,
          minutes: e.endedAt
            ? Math.round((e.endedAt.getTime() - e.startedAt.getTime()) / 60_000)
            : null,
        })),
      });
    },
  },
];

function match(method: string, path: string[]) {
  let pathMatched = false;
  for (const r of routes) {
    if (r.pattern.length !== path.length) continue;
    const params: string[] = [];
    if (
      !r.pattern.every((p, i) =>
        p.startsWith(":") ? (params.push(path[i]!), true) : p === path[i],
      )
    )
      continue;
    pathMatched = true;
    if (r.method === method) return { route: r, params, pathMatched };
  }
  return { route: null, params: [] as string[], pathMatched };
}

// --- idempotency -----------------------------------------------------------------------------

const IDEMPOTENCY_TTL_MS = 24 * 3_600_000;

async function withIdempotency(ctx: Ctx, run: () => Promise<ApiResponse>): Promise<ApiResponse> {
  const key = ctx.req.headers.get("idempotency-key");
  if (!key || ctx.req.method === "GET") return run();
  if (key.length > 200) fail(400, "invalid_idempotency_key", "Idempotency-Key is too long.");
  const requestHash = createHash("sha256")
    .update(`${ctx.req.method} ${ctx.req.path.join("/")} ${JSON.stringify(ctx.req.body ?? null)}`)
    .digest("hex");
  const since = new Date(Date.now() - IDEMPOTENCY_TTL_MS);
  // Claim the key first (status 0 = in progress), so two concurrent retries can't both apply.
  try {
    await prisma.idempotencyKey.create({
      data: { tokenId: ctx.tokenId, key, requestHash, status: 0, body: {} },
    });
  } catch (e) {
    if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002")) throw e;
    const prev = await prisma.idempotencyKey.findUnique({
      where: { tokenId_key: { tokenId: ctx.tokenId, key } },
    });
    if (prev && prev.createdAt < since) {
      await prisma.idempotencyKey.delete({ where: { id: prev.id } });
      return withIdempotency(ctx, run);
    }
    if (!prev) return withIdempotency(ctx, run);
    if (prev.requestHash !== requestHash)
      fail(422, "idempotency_key_reused", "This Idempotency-Key was used for a different request.");
    if (prev.status === 0)
      fail(409, "request_in_progress", "A request with this Idempotency-Key is still running.");
    return { status: prev.status, body: prev.body, headers: { "Idempotent-Replayed": "true" } };
  }
  let res: ApiResponse;
  try {
    res = await run();
  } catch (e) {
    if (e instanceof ApiError && e.status < 500) res = errorResponse(e);
    else {
      await prisma.idempotencyKey.deleteMany({ where: { tokenId: ctx.tokenId, key } });
      throw e;
    }
  }
  await prisma.idempotencyKey.update({
    where: { tokenId_key: { tokenId: ctx.tokenId, key } },
    data: { status: res.status, body: res.body as Prisma.InputJsonValue },
  });
  return res;
}

function errorResponse(e: ApiError): ApiResponse {
  return { status: e.status, body: { error: { code: e.code, message: e.message, ...e.extra } } };
}

// --- entry -----------------------------------------------------------------------------------

export async function handleApi(req: ApiRequest): Promise<ApiResponse> {
  const base = { "API-Version": API_VERSION, "Cache-Control": "no-store" };
  try {
    if (req.method === "GET" && req.path.join("/") === "openapi.json")
      return {
        status: 200,
        body: openApiDocument(req.appUrl),
        headers: { "API-Version": API_VERSION },
      };
    const auth = await authenticate(req.headers.get("authorization"));
    if (!auth.ok) {
      const res = errorResponse(new ApiError(auth.status, auth.code, auth.message));
      return { ...res, headers: { ...base, "WWW-Authenticate": "Bearer" } };
    }
    if (!(await allow("api", auth.tokenId)))
      return {
        ...errorResponse(
          new ApiError(429, "rate_limited", "Too many requests. Slow down to 600 a minute."),
        ),
        headers: { ...base, "Retry-After": "60" },
      };
    const { route, params, pathMatched } = match(req.method, req.path);
    if (!route)
      return {
        ...errorResponse(
          pathMatched
            ? new ApiError(405, "method_not_allowed", `${req.method} isn’t supported here.`)
            : new ApiError(404, "not_found", "Not found."),
        ),
        headers: base,
      };
    if (!auth.scopes.includes(route.scope))
      return {
        ...errorResponse(
          new ApiError(403, "insufficient_scope", `This token needs the "${route.scope}" scope.`),
        ),
        headers: base,
      };
    const ctx: Ctx = { user: auth.user, scopes: auth.scopes, tokenId: auth.tokenId, req };
    const res = await withContext(
      { source: "API", depth: 0, via: { kind: "token", id: auth.tokenId } },
      () => withIdempotency(ctx, () => route.handler(ctx, params)),
    );
    return { ...res, headers: { ...base, ...res.headers } };
  } catch (e) {
    if (e instanceof ApiError) return { ...errorResponse(e), headers: base };
    console.error("API error", e);
    return {
      status: 500,
      body: { error: { code: "internal", message: "Something went wrong on our side." } },
      headers: base,
    };
  }
}

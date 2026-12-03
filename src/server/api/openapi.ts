/** OpenAPI 3.1 description of REST API v1 (SPEC.md §10, deliverable "API documentation"). */
import { EVENTS } from "@/lib/domain/integration-events";

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const id = { type: "string", format: "uuid" };
const json = (schema: unknown) => ({ content: { "application/json": { schema } } });
const errors = {
  "401": { description: "Missing, invalid, expired or revoked token", ...json(ref("Error")) },
  "403": {
    description: "The token lacks the scope, or the action isn’t allowed",
    ...json(ref("Error")),
  },
  "404": {
    description: "Not found, or not visible to the token’s owner (the two look the same)",
    ...json(ref("Error")),
  },
  "429": { description: "More than 600 requests a minute for this token", ...json(ref("Error")) },
};
const writeErrors = {
  ...errors,
  "409": {
    description: "Version conflict, or the same Idempotency-Key is still running",
    ...json(ref("Error")),
  },
  "422": {
    description: "Invalid input, a workflow rule, or an Idempotency-Key reused for another request",
    ...json(ref("Error")),
  },
};
const idem = {
  name: "Idempotency-Key",
  in: "header",
  required: false,
  description:
    "Any unique string. Retrying with the same key within 24 hours returns the first response instead of applying the change twice.",
  schema: { type: "string", maxLength: 200 },
};
const pathId = (name = "taskId") => ({ name, in: "path", required: true, schema: id });

export function openApiDocument(appUrl: string) {
  return {
    openapi: "3.1.0",
    info: {
      title: "Task management API",
      version: "1",
      description:
        "Personal tokens act with their owner's access at the time of each request and never more. Anything the owner can't see answers 404, exactly like something that doesn't exist. Restricted workspaces are reachable only where a Super Admin has opened them to the API. Changes are audited with source API.",
    },
    servers: [{ url: `${appUrl}/api/v1` }],
    security: [{ token: [] }],
    components: {
      securitySchemes: {
        token: {
          type: "http",
          scheme: "bearer",
          description:
            "A personal API token (tm_…) from Settings → Developer. Scopes: read, write.",
        },
      },
      schemas: {
        Error: {
          type: "object",
          required: ["error"],
          properties: {
            error: {
              type: "object",
              required: ["code", "message"],
              properties: {
                code: { type: "string" },
                message: { type: "string" },
                field: { type: "string" },
              },
            },
          },
        },
        Status: {
          type: "object",
          properties: {
            id,
            name: { type: "string" },
            category: { enum: ["NOT_STARTED", "ACTIVE", "REVIEW", "PAUSED", "DONE", "CANCELLED"] },
          },
        },
        Task: {
          type: "object",
          properties: {
            id,
            key: { type: "string", examples: ["WEB-42"] },
            title: { type: "string" },
            description: { type: "string", description: "Plain text" },
            status: ref("Status"),
            priority: { enum: ["URGENT", "HIGH", "MEDIUM", "LOW"] },
            due: {
              type: ["string", "null"],
              format: "date",
              description: "Date in the workspace timezone",
            },
            dueAt: { type: ["string", "null"], format: "date-time" },
            startDate: { type: ["string", "null"], format: "date" },
            estimateMinutes: { type: ["integer", "null"] },
            loggedMinutes: { type: "integer" },
            progress: { type: ["integer", "null"] },
            assignees: {
              type: "array",
              items: { type: "object", properties: { id, name: { type: "string" } } },
            },
            accountableId: { type: ["string", "null"], format: "uuid" },
            labels: { type: "array", items: { type: "string" } },
            parentId: { type: ["string", "null"], format: "uuid" },
            projectId: id,
            workspaceId: id,
            version: {
              type: "integer",
              description: "Send it back on PATCH to avoid overwriting someone else's change",
            },
            createdAt: { type: "string", format: "date-time" },
            updatedAt: { type: "string", format: "date-time" },
            completedAt: { type: ["string", "null"], format: "date-time" },
            url: { type: "string", format: "uri" },
          },
        },
        Comment: {
          type: "object",
          properties: {
            id,
            parentId: { type: ["string", "null"], format: "uuid" },
            author: { type: "object", properties: { id, name: { type: "string" } } },
            kind: { enum: ["REGULAR", "MANAGER"] },
            visibility: { type: "string" },
            text: { type: "string" },
            createdAt: { type: "string", format: "date-time" },
            editedAt: { type: ["string", "null"], format: "date-time" },
            resolvedAt: { type: ["string", "null"], format: "date-time" },
          },
        },
        WebhookEvent: {
          type: "object",
          description: `Sent to webhooks as POST with headers X-Webhook-Id, X-Webhook-Timestamp and X-Webhook-Signature: "v1=" + hex HMAC-SHA256 of "<timestamp>.<body>" with the webhook's secret. Events: ${Object.keys(EVENTS).join(", ")}.`,
          properties: {
            id,
            type: { enum: Object.keys(EVENTS) },
            createdAt: { type: "string", format: "date-time" },
            workspaceId: id,
            data: { type: "object", properties: { task: ref("Task"), commentId: id } },
          },
        },
      },
    },
    paths: {
      "/me": {
        get: {
          summary: "The token's owner",
          responses: { "200": { description: "OK" }, ...errors },
        },
      },
      "/workspaces": {
        get: {
          summary: "Workspaces you can see",
          responses: { "200": { description: "OK" }, ...errors },
        },
      },
      "/workspaces/{workspaceId}/statuses": {
        get: {
          summary: "The workspace's workflow statuses",
          parameters: [pathId("workspaceId")],
          responses: { "200": { description: "OK" }, ...errors },
        },
      },
      "/projects": {
        get: {
          summary: "Projects you can see",
          parameters: [{ name: "workspaceId", in: "query", schema: id }],
          responses: { "200": { description: "OK" }, ...errors },
        },
      },
      "/tasks": {
        get: {
          summary: "Tasks you can see, most recently changed first",
          parameters: [
            { name: "workspaceId", in: "query", schema: id },
            { name: "projectId", in: "query", schema: id },
            {
              name: "assigneeId",
              in: "query",
              schema: { type: "string" },
              description: 'An id, or "me"',
            },
            {
              name: "status",
              in: "query",
              schema: { enum: ["NOT_STARTED", "ACTIVE", "REVIEW", "PAUSED", "DONE", "CANCELLED"] },
            },
            { name: "updatedSince", in: "query", schema: { type: "string", format: "date-time" } },
            {
              name: "limit",
              in: "query",
              schema: { type: "integer", minimum: 1, maximum: 100, default: 50 },
            },
            {
              name: "cursor",
              in: "query",
              schema: { type: "string" },
              description: "nextCursor from the previous page",
            },
          ],
          responses: {
            "200": json({
              type: "object",
              properties: {
                data: { type: "array", items: ref("Task") },
                nextCursor: { type: ["string", "null"] },
              },
            }),
            ...errors,
          },
        },
        post: {
          summary: "Create a task (scope: write)",
          parameters: [idem],
          requestBody: json({
            type: "object",
            required: ["projectId", "title"],
            properties: {
              projectId: id,
              title: { type: "string", maxLength: 500 },
              description: { type: "string" },
              priority: { enum: ["URGENT", "HIGH", "MEDIUM", "LOW"] },
              due: { type: ["string", "null"], format: "date" },
              assigneeIds: { type: "array", items: id, maxItems: 20 },
              statusId: id,
              parentId: id,
              estimateMinutes: { type: ["integer", "null"], minimum: 0 },
            },
          }),
          responses: {
            "201": json({ type: "object", properties: { data: ref("Task") } }),
            ...writeErrors,
          },
        },
      },
      "/tasks/{taskId}": {
        get: {
          summary: "One task",
          parameters: [pathId()],
          responses: {
            "200": json({ type: "object", properties: { data: ref("Task") } }),
            ...errors,
          },
        },
        patch: {
          summary:
            "Change a task (scope: write). Status moves follow the workspace's workflow rules.",
          parameters: [pathId(), idem],
          requestBody: json({
            type: "object",
            properties: {
              version: {
                type: "integer",
                description: "The version you read; a newer one answers 409",
              },
              title: { type: "string", maxLength: 500 },
              description: { type: "string" },
              priority: { enum: ["URGENT", "HIGH", "MEDIUM", "LOW"] },
              due: { type: ["string", "null"], format: "date" },
              estimateMinutes: { type: ["integer", "null"], minimum: 0 },
              statusId: id,
              reason: {
                type: "string",
                description: "Needed for Blocked, reopening and restoring",
              },
              assigneeIds: { type: "array", items: id, maxItems: 20 },
              accountableId: { type: ["string", "null"], format: "uuid" },
              labels: { type: "array", items: { type: "string" }, maxItems: 20 },
            },
          }),
          responses: {
            "200": json({ type: "object", properties: { data: ref("Task") } }),
            ...writeErrors,
          },
        },
        delete: {
          summary: "Move a task (and its subtasks) to Trash (scope: write)",
          parameters: [pathId(), idem],
          responses: { "200": { description: "OK" }, ...writeErrors },
        },
      },
      "/tasks/{taskId}/comments": {
        get: {
          summary:
            "Comments you can see on a task (private manager comments only for those allowed)",
          parameters: [pathId()],
          responses: {
            "200": json({
              type: "object",
              properties: { data: { type: "array", items: ref("Comment") } },
            }),
            ...errors,
          },
        },
        post: {
          summary: "Post a comment (scope: write)",
          parameters: [pathId(), idem],
          requestBody: json({
            type: "object",
            required: ["text"],
            properties: { text: { type: "string" }, parentId: id },
          }),
          responses: { "201": { description: "Created" }, ...writeErrors },
        },
      },
      "/tasks/{taskId}/time-entries": {
        get: {
          summary: "Time logged on a task",
          parameters: [pathId()],
          responses: { "200": { description: "OK" }, ...errors },
        },
      },
    },
    webhooks: {
      taskEvent: {
        post: {
          summary: "Events sent to your webhook",
          requestBody: json(ref("WebhookEvent")),
          responses: { "2XX": { description: "Received. Anything else is retried with backoff." } },
        },
      },
    },
  };
}

#!/usr/bin/env node
/**
 * Load test at seed scale (SPEC.md §12, §13.6). Run against a production build (`pnpm start`)
 * whose database holds the demo seed plus `pnpm db:seed:scale` (500 people, 100,000 tasks):
 *
 *   LOAD_BASE_URL=http://localhost:3200 node scripts/load-test.mjs
 *
 * It signs in through the real auth API, then drives the pages, GET routes and server actions
 * the app itself uses (actions are called the way the browser calls them: POST with a
 * Next-Action header, ids read from the build).
 *
 * Load model (open loop, so slow responses don't slow the arrivals): at peak a fifth of the
 * 500 people are active and each makes a request about every 10 seconds, which is 10 requests
 * a second (LOAD_RPS), spread evenly over the targets for LOAD_SECONDS (default 90). Fails if
 * any request errors or if a target's p95 is over budget: 300 ms for reads, 500 ms for
 * writes. Writes a JSON report to .lighthouseci/load.json.
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { PrismaClient } from "@prisma/client";

const base = process.env.LOAD_BASE_URL ?? "http://localhost:3200";
const RPS = Number(process.env.LOAD_RPS ?? 10);
const SECONDS = Number(process.env.LOAD_SECONDS ?? 90);
const WARMUP = 3;
const BUDGET = { read: 300, write: 500 };

// --- action ids from the build -------------------------------------------------------------
function actionIds(names) {
  const found = {};
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith(".js")) {
        const src = readFileSync(p, "utf8");
        for (const m of src.matchAll(/"([0-9a-f]{40,42})",[^"]{0,80}?"(\w+Action)"/g))
          if (names.includes(m[2])) found[m[2]] = m[1];
      }
    }
  };
  walk(".next/static");
  const missing = names.filter((n) => !found[n]);
  if (missing.length) throw new Error(`Action ids not found in the build: ${missing.join(", ")}`);
  return found;
}
const ACT = actionIds([
  "createTaskAction",
  "updateTaskAction",
  "createCommentAction",
  "searchTasksAction",
]);

// --- sign in -------------------------------------------------------------------------------
async function signIn(email) {
  const res = await fetch(`${base}/api/auth/sign-in/email`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: base },
    body: JSON.stringify({ email, password: "demo-password-123" }),
  });
  if (!res.ok) throw new Error(`sign-in failed for ${email}: ${res.status}`);
  return res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
}
const admin = await signIn("admin@demo.test");
const member = await signIn("member@demo.test");

// --- ids at scale ----------------------------------------------------------------------------
const db = new PrismaClient();
const DEMO = "00000000-0000-4000-8000-000000000001";
const ws = await db.workspace.findFirst({ where: { orgId: DEMO, name: "Scale test" } });
if (!ws) throw new Error("No scale data: run `pnpm db:seed:scale` on this database first.");
const projects = await db.project.findMany({
  where: { workspaceId: ws.id },
  orderBy: { key: "asc" },
});
const p1 = projects[0];
const sample = await db.task.findMany({
  where: { projectId: { in: projects.map((p) => p.id) }, deletedAt: null, parentId: null },
  orderBy: { number: "asc" },
  take: 3 * RPS * SECONDS + 100,
  select: { id: true, version: true, projectId: true },
});
const memberId = (await db.user.findFirstOrThrow({ where: { email: "member@demo.test" } })).id;
// A personal API token for the REST targets (§10), stored the way the token service stores it
// (SHA-256 only) and revoked when the run ends. Needs the api flag (FEATURE_FLAGS + the seed).
const adminId = (await db.user.findFirstOrThrow({ where: { email: "admin@demo.test" } })).id;
const apiToken = `tm_${randomBytes(32).toString("base64url")}`;
const apiRow = await db.apiToken.create({
  data: {
    orgId: DEMO,
    userId: adminId,
    name: "Load test",
    prefix: apiToken.slice(0, 11),
    hash: createHash("sha256").update(apiToken).digest("hex"),
    scopes: ["read", "write"],
    expiresAt: new Date(Date.now() + 86_400_000),
  },
});
const counts = {
  people: await db.user.count({ where: { orgId: DEMO } }),
  tasks: await db.task.count({ where: { project: { orgId: DEMO } } }),
};

// --- request helpers ---------------------------------------------------------------------------
async function get(path, cookie) {
  const res = await fetch(base + path, { headers: { cookie }, redirect: "manual" });
  await res.arrayBuffer();
  if (res.status !== 200) throw new Error(`GET ${path} → ${res.status}`);
}
async function api(method, path, body) {
  const res = await fetch(`${base}/api/v1/${path}`, {
    method,
    headers: {
      authorization: `Bearer ${apiToken}`,
      ...(body
        ? { "content-type": "application/json", "idempotency-key": randomBytes(12).toString("hex") }
        : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  await res.arrayBuffer();
  if (res.status !== (method === "POST" ? 201 : 200))
    throw new Error(`${method} /api/v1/${path} → ${res.status}`);
}
async function action(page, id, args, cookie) {
  const res = await fetch(base + page, {
    method: "POST",
    headers: {
      cookie,
      origin: base,
      accept: "text/x-component",
      "next-action": id,
      "content-type": "text/plain;charset=UTF-8",
    },
    body: JSON.stringify(args),
  });
  const text = await res.text();
  if (res.status !== 200) throw new Error(`action → ${res.status}`);
  if (text.includes('"ok":false')) throw new Error(`action refused: ${text.slice(-200)}`);
}

let cursor = 0;
const nextTask = () => sample[cursor++ % sample.length];
const doc = (t) => ({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text: t }] }],
});
const projectPage = `/projects/${p1.id}`;

const targets = [
  // Reads: pages render on the server with the data the person can see.
  { kind: "read", name: "My tasks (page)", run: () => get("/my-tasks", admin) },
  { kind: "read", name: "My tasks, member (page)", run: () => get("/my-tasks", member) },
  { kind: "read", name: "Project list, 2,000 tasks (page)", run: () => get(projectPage, admin) },
  {
    kind: "read",
    name: "Project board (page)",
    run: () => get(`${projectPage}?view=board`, admin),
  },
  { kind: "read", name: "Task page", run: () => get(`/tasks/${nextTask().id}`, admin) },
  { kind: "read", name: "Inbox (page)", run: () => get("/inbox", admin) },
  { kind: "read", name: "Needs attention (page)", run: () => get("/attention", admin) },
  { kind: "read", name: "Dashboard (page)", run: () => get("/dashboard", admin) },
  {
    kind: "read",
    name: "Dashboard, 12 weeks (page)",
    run: () => get("/dashboard?range=12w", admin),
  },
  { kind: "read", name: "Scorecard, member (page)", run: () => get("/scorecard", member) },
  { kind: "read", name: "Audit log (page)", run: () => get("/admin?section=audit", admin) },
  {
    kind: "read",
    name: "Task history (GET)",
    run: () => get(`/api/tasks/${nextTask().id}/history?type=all`, admin),
  },
  {
    kind: "read",
    name: "Task activity (GET)",
    run: () => get(`/api/tasks/${nextTask().id}/activity`, admin),
  },
  {
    kind: "read",
    name: "Search (action)",
    run: () => action(projectPage, ACT.searchTasksAction, ["invoice batch"], admin),
  },
  {
    kind: "read",
    name: "API: list tasks (GET)",
    run: () => api("GET", `tasks?projectId=${p1.id}&limit=50`),
  },
  { kind: "read", name: "API: task (GET)", run: () => api("GET", `tasks/${nextTask().id}`) },
  // Writes: each request changes a different task, as people do.
  {
    kind: "write",
    name: "Create task (action)",
    run: () =>
      action(
        projectPage,
        ACT.createTaskAction,
        [{ projectId: p1.id, title: `Load test task ${Date.now()}`, assigneeIds: [memberId] }],
        admin,
      ),
  },
  {
    kind: "write",
    name: "Edit task field (action)",
    run: () => {
      const t = nextTask();
      return action(
        projectPage,
        ACT.updateTaskAction,
        [t.id, t.version, { title: `Edited ${Date.now()}` }],
        admin,
      );
    },
  },
  {
    kind: "write",
    name: "API: create task (POST)",
    run: () => api("POST", "tasks", { projectId: p1.id, title: `API load test ${Date.now()}` }),
  },
  {
    kind: "write",
    name: "Comment (action)",
    run: () =>
      action(
        projectPage,
        ACT.createCommentAction,
        [nextTask().id, { body: doc("Load test note") }],
        admin,
      ),
  },
];

console.log(
  `Load test: ${counts.people} people, ${counts.tasks} tasks; ${RPS} requests/s for ${SECONDS} s over ${targets.length} targets\n`,
);
let failed = false;
for (const t of targets) {
  try {
    for (let i = 0; i < WARMUP; i++) await t.run();
  } catch (e) {
    failed = true;
    console.log(`✗ ${t.name}: ${e.message}`);
  }
}
const times = new Map(targets.map((t) => [t, []]));
const errors = new Map(targets.map((t) => [t, []]));
const inflight = [];
const t0 = performance.now();
for (let k = 0; k < RPS * SECONDS; k++) {
  const due = t0 + (k * 1000) / RPS;
  const wait = due - performance.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  const t = targets[k % targets.length];
  const s = performance.now();
  inflight.push(
    t.run().then(
      () => times.get(t).push(performance.now() - s),
      (e) => errors.get(t).push(e.message),
    ),
  );
}
await Promise.all(inflight);

const results = [];
for (const t of targets) {
  const ts = times.get(t).sort((a, b) => a - b);
  const errs = errors.get(t);
  const pct = (p) => ts[Math.min(ts.length - 1, Math.ceil((p / 100) * ts.length) - 1)] ?? Infinity;
  const r = {
    name: t.name,
    kind: t.kind,
    n: ts.length,
    errors: errs.length,
    p50: pct(50),
    p95: pct(95),
    max: ts.at(-1) ?? Infinity,
  };
  r.ok = errs.length === 0 && r.p95 <= BUDGET[t.kind];
  if (!r.ok) failed = true;
  results.push(r);
  console.log(
    `${r.ok ? "✓" : "✗"} ${r.name.padEnd(36)} ${r.kind.padEnd(5)} p50 ${r.p50.toFixed(0).padStart(4)} ms  p95 ${r.p95
      .toFixed(0)
      .padStart(
        4,
      )} ms  (budget ${BUDGET[t.kind]} ms)${errs.length ? `  ${errs.length} errors: ${errs[0]}` : ""}`,
  );
}
await db.apiToken.update({ where: { id: apiRow.id }, data: { revokedAt: new Date() } });
await db.$disconnect();
mkdirSync(".lighthouseci", { recursive: true });
writeFileSync(
  ".lighthouseci/load.json",
  JSON.stringify(
    { at: new Date().toISOString(), counts, rps: RPS, seconds: SECONDS, results },
    null,
    2,
  ),
);
if (failed) {
  console.error("\nLoad test failed: see above.");
  process.exit(1);
}
console.log("\nAll within budget.");

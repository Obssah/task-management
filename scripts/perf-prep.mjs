#!/usr/bin/env node
/**
 * Prepare the speed-budget runs (SPEC.md §12, §13.2): sign in as the demo Admin through the
 * real auth API against a running server, look up real page ids, and write
 * .lighthouseci/perf.json with { base, cookie, urls } for Lighthouse and the JS budget.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";

const base = process.env.PERF_BASE_URL ?? "http://localhost:3200";
const res = await fetch(`${base}/api/auth/sign-in/email`, {
  method: "POST",
  headers: { "content-type": "application/json", origin: base },
  body: JSON.stringify({ email: "admin@demo.test", password: "demo-password-123" }),
});
if (!res.ok) throw new Error(`sign-in failed: ${res.status} ${await res.text()}`);
const cookie = res.headers
  .getSetCookie()
  .map((c) => c.split(";")[0])
  .join("; ");

const prisma = new PrismaClient();
const DEMO = "00000000-0000-4000-8000-000000000001";
const web = await prisma.project.findFirstOrThrow({ where: { orgId: DEMO, key: "WEB" } });
const task = await prisma.task.findFirstOrThrow({ where: { projectId: web.id, number: 101 } });
await prisma.$disconnect();

const paths = [
  "/my-tasks",
  `/projects/${web.id}`,
  `/projects/${web.id}?view=board`,
  `/projects/${web.id}?view=calendar`,
  `/projects/${web.id}?task=${task.id}`,
  `/tasks/${task.id}`,
  "/trash",
  "/inbox",
  "/attention",
  "/timesheet",
  "/dashboard",
  "/scorecard",
  "/admin",
  // Release 2 (phase 8): the heaviest client screens are the import wizard and the rule editor.
  "/settings/developer",
  `/projects/${web.id}/import`,
  `/workspaces/${web.workspaceId}/settings/integrations`,
  "/developers",
];
mkdirSync(".lighthouseci", { recursive: true });
writeFileSync(
  ".lighthouseci/perf.json",
  JSON.stringify(
    { base, cookie, urls: paths.map((p) => base + p), publicUrls: [`${base}/sign-in`] },
    null,
    2,
  ),
);
console.log(`perf.json written: ${paths.length + 1} pages, signed in as admin@demo.test`);

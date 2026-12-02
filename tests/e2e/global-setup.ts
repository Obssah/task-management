/**
 * Before the suite: reset the demo seed, sign every demo role in through the real auth API,
 * save their browser state, and record the real project and task ids.
 */
import { execSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { request, type FullConfig } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { AUTH_DIR, PASSWORD, stateFor, USERS, type Fixtures, type UserKey } from "./helpers";

const DEMO_ORG_ID = "00000000-0000-4000-8000-000000000001";

export default async function globalSetup(config: FullConfig) {
  const baseURL = config.projects[0]!.use.baseURL!;
  execSync("pnpm -s db:seed --reset", { stdio: "inherit" });
  mkdirSync(AUTH_DIR, { recursive: true });

  for (const key of Object.keys(USERS) as UserKey[]) {
    const ctx = await request.newContext({ baseURL, extraHTTPHeaders: { origin: baseURL } });
    const res = await ctx.post("/api/auth/sign-in/email", {
      data: { email: USERS[key], password: PASSWORD },
    });
    if (!res.ok())
      throw new Error(`sign-in failed for ${key}: ${res.status()} ${await res.text()}`);
    await ctx.storageState({ path: stateFor(key) });
    await ctx.dispose();
  }

  const prisma = new PrismaClient();
  const projects = await prisma.project.findMany({
    where: { orgId: DEMO_ORG_ID },
    select: { id: true, key: true },
  });
  const workspaces = await prisma.workspace.findMany({
    where: { orgId: DEMO_ORG_ID },
    select: { id: true, name: true },
  });
  const tasks = await prisma.task.findMany({
    where: { orgId: DEMO_ORG_ID },
    select: { id: true, number: true, project: { select: { key: true } } },
  });
  await prisma.$disconnect();
  const fx: Fixtures = {
    projects: Object.fromEntries(projects.map((p) => [p.key, p.id])),
    workspaces: Object.fromEntries(workspaces.map((w) => [w.name, w.id])),
    tasks: Object.fromEntries(tasks.map((t) => [`${t.project.key}-${t.number}`, t.id])),
  };
  writeFileSync(join(AUTH_DIR, "fixtures.json"), JSON.stringify(fx, null, 2));
}

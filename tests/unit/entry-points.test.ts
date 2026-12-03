import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { ENTRY_POINTS } from "@/lib/auth/entry-points";

const ROOT = join(__dirname, "../..");

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

const files = walk(join(ROOT, "src")).map((p) => relative(ROOT, p).split("\\").join("/"));
const isEntry = (f: string) =>
  /\/(page|route)\.tsx?$/.test(f) ||
  (/\.(ts|tsx)$/.test(f) && /^\s*["']use server["']/m.test(readFileSync(join(ROOT, f), "utf8"))) ||
  f === "src/server/realtime-server.ts";

describe("every entry point has a policy (§1.3: deny by default)", () => {
  const entries = files.filter(isEntry);

  it.each(entries)("%s is registered", (f) => {
    expect(
      ENTRY_POINTS[f],
      `Add ${f} to src/lib/auth/entry-points.ts with its policy`,
    ).toBeDefined();
  });

  it("registry has no stale entries", () => {
    expect(Object.keys(ENTRY_POINTS).filter((k) => !files.includes(k))).toEqual([]);
  });

  it("only health, sign-in, account recovery, the privacy page and auth endpoints are public", () => {
    const pub = Object.entries(ENTRY_POINTS)
      .filter(([, g]) => g === "public")
      .map(([k]) => k)
      .sort();
    expect(pub).toEqual([
      "src/app/api/auth/[...all]/route.ts",
      "src/app/api/health/route.ts",
      "src/app/forgot-password/page.tsx",
      "src/app/page.tsx",
      // §6.2: readable before accepting an invitation; reads only org-level switches.
      "src/app/privacy/page.tsx",
      "src/app/reset-password/page.tsx",
      "src/app/sign-in/page.tsx",
    ]);
  });
});

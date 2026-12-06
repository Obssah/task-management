#!/usr/bin/env node
/**
 * Licence allow-list for every production dependency (SPEC.md §13.2 security checks).
 *
 * GitHub's dependency review does this for new dependencies only, and only where GitHub
 * Advanced Security is on; this private repository doesn't have it, so CI runs this check on
 * the whole production tree instead.
 */
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

export const ALLOWED = new Set([
  "MIT",
  "Apache-2.0",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "ISC",
  "0BSD",
  "BlueOak-1.0.0",
  "CC0-1.0",
  "CC-BY-4.0",
  "Python-2.0",
  "MPL-2.0",
  "Unlicense",
  "OFL-1.1",
]);

/**
 * Reviewed exceptions, by package name pattern. sharp's prebuilt binaries bundle libvips
 * (LGPL-3.0-or-later), loaded as a shared library and not modified; Next.js uses it for images.
 * Windows ships it inside @img/sharp-win32-*, Linux as separate @img/sharp-libvips-* packages.
 */
export const EXCEPTIONS = [
  {
    name: /^@img\/sharp-/,
    licences: ["Apache-2.0 AND LGPL-3.0-or-later", "LGPL-3.0-or-later"],
  },
];

/** "MIT OR Apache-2.0" passes if one side is allowed; "A AND B" needs both. */
export function allowed(expression) {
  const e = expression.replace(/[()]/g, "").trim();
  if (e.includes(" OR ")) return e.split(" OR ").some((part) => allowed(part));
  if (e.includes(" AND ")) return e.split(" AND ").every((part) => allowed(part));
  return ALLOWED.has(e);
}

export function problems(byLicence) {
  const out = [];
  for (const [licence, packages] of Object.entries(byLicence)) {
    if (allowed(licence)) continue;
    for (const p of packages) {
      const excused = EXCEPTIONS.some((x) => x.name.test(p.name) && x.licences.includes(licence));
      if (!excused) out.push(`${p.name}@${p.versions.join(",")}: ${licence}`);
    }
  }
  return out;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const json = execFileSync("pnpm", ["licenses", "list", "--prod", "--json"], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    shell: process.platform === "win32",
  });
  const found = problems(JSON.parse(json));
  if (found.length) {
    console.error(`Licences outside the allow-list:\n  ${found.join("\n  ")}`);
    process.exit(1);
  }
  console.log("All production dependency licences are on the allow-list.");
}

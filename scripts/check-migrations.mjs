#!/usr/bin/env node
/**
 * Destructive-migration gate (SPEC.md §13.2 step 4, §13.4 expand-then-contract).
 * Fails if a migration added since BASE_REF drops or renames a table or column, or changes a
 * column type, unless ALLOW_DESTRUCTIVE=true (set by CI when the pull request carries the
 * "approved-destructive-migration" label).
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const base = process.env.BASE_REF ?? "origin/main";
// A leading dash would turn the ref into a git option.
if (base.startsWith("-")) {
  console.error(`BASE_REF must be a branch or commit, not "${base}".`);
  process.exit(1);
}
const allow = process.env.ALLOW_DESTRUCTIVE === "true";
const DESTRUCTIVE = [
  /\bDROP\s+TABLE\b/i,
  /\bDROP\s+COLUMN\b/i,
  /\bRENAME\s+(COLUMN|TO)\b/i,
  /\bALTER\s+COLUMN\s+\S+\s+(SET\s+DATA\s+)?TYPE\b/i,
  /\bTRUNCATE\b/i,
];

let changed = [];
try {
  // Arguments, not a shell string: BASE_REF comes from a branch name, which may hold shell syntax.
  changed = execFileSync(
    "git",
    ["diff", "--name-only", "--diff-filter=AM", `${base}...HEAD`, "--", "prisma/migrations"],
    { encoding: "utf8" },
  )
    .split("\n")
    .filter((f) => f.endsWith(".sql"));
} catch {
  console.log(`Cannot diff against ${base}; checking all migrations.`);
  changed = execFileSync("git", ["ls-files", "prisma/migrations"], { encoding: "utf8" })
    .split("\n")
    .filter((f) => f.endsWith(".sql"));
}

const hits = [];
for (const file of changed) {
  const sql = readFileSync(file, "utf8").replace(/--.*$/gm, "");
  for (const re of DESTRUCTIVE) if (re.test(sql)) hits.push(`${file}: ${re}`);
}

if (hits.length === 0) {
  console.log(`No destructive statements in ${changed.length} new migration file(s).`);
} else if (allow) {
  console.log("Destructive statements approved by label:\n" + hits.join("\n"));
} else {
  console.error(
    "Destructive migration statements found. Ship removals in a later release (expand-then-contract),\n" +
      'or add the "approved-destructive-migration" label after review:\n' +
      hits.join("\n"),
  );
  process.exit(1);
}

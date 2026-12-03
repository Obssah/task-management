/**
 * Imports (SPEC.md §10): CSV, Notion's CSV export and Trello's JSON export, turned into one
 * normalized row shape. Pure, so the preview in the browser and the job in the worker read a
 * file the same way.
 */
export const MAX_IMPORT_ROWS = 2000;
export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;

export type ImportSourceName = "CSV" | "NOTION" | "TRELLO";
export const FIELDS = [
  "title",
  "description",
  "status",
  "priority",
  "due",
  "assignees",
  "labels",
] as const;
export type Field = (typeof FIELDS)[number];
export type Mapping = Partial<Record<Field, number | null>>;

/** One row from the file, before statuses and people are matched to this workspace. */
export interface SourceRow {
  title: string;
  description: string;
  status: string;
  priority: string;
  due: string;
  assignees: string[];
  labels: string[];
}

/** RFC 4180 CSV: quoted fields, doubled quotes, CRLF or LF, a leading BOM. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const s = text.replace(/^﻿/, "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (quoted) {
      if (c === '"') {
        if (s[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
    } else if (c === '"' && field === "") quoted = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(field);
      field = "";
      if (row.some((f) => f.trim())) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f.trim())) rows.push(row);
  return rows;
}

const SYNONYMS: Record<Field, string[]> = {
  title: ["title", "name", "task", "task name", "summary", "subject", "card name"],
  description: ["description", "details", "notes", "body", "desc", "content"],
  status: ["status", "state", "stage", "list", "column"],
  priority: ["priority", "importance", "severity"],
  due: ["due", "due date", "deadline", "date", "due on", "end date"],
  assignees: [
    "assignee",
    "assignees",
    "assign",
    "assigned to",
    "owner",
    "owners",
    "members",
    "person",
  ],
  labels: ["labels", "label", "tags", "tag", "categories", "category"],
};

/** Guess which column holds which field from the header names. */
export function suggestMapping(header: string[]): Mapping {
  const norm = header.map((h) => h.trim().toLowerCase());
  const m: Mapping = {};
  const used = new Set<number>();
  for (const f of FIELDS) {
    const i = norm.findIndex((h, j) => !used.has(j) && SYNONYMS[f].includes(h));
    if (i >= 0) {
      m[f] = i;
      used.add(i);
    } else m[f] = null;
  }
  return m;
}

/** People and labels are often "a, b" or "a; b" in one cell. */
const list = (v: string) =>
  v
    .split(/[,;\n]/)
    .map((x) => x.trim())
    .filter(Boolean);

export function rowsFromTable(table: string[][], mapping: Mapping): SourceRow[] {
  const cell = (r: string[], f: Field) => {
    const i = mapping[f];
    return i === null || i === undefined ? "" : (r[i] ?? "").trim();
  };
  return table.slice(1).map((r) => ({
    title: cell(r, "title"),
    description: cell(r, "description"),
    status: cell(r, "status"),
    priority: cell(r, "priority"),
    due: cell(r, "due"),
    // Notion exports people as "Name (email)" or just names.
    assignees: list(cell(r, "assignees")).map((a) => /\(([^)]+@[^)]+)\)/.exec(a)?.[1] ?? a),
    labels: list(cell(r, "labels")),
  }));
}

interface TrelloExport {
  name?: string;
  cards?: {
    name?: string;
    desc?: string;
    due?: string | null;
    dueComplete?: boolean;
    closed?: boolean;
    idList?: string;
    idMembers?: string[];
    labels?: { name?: string; color?: string }[];
  }[];
  lists?: { id: string; name?: string; closed?: boolean }[];
  members?: { id: string; fullName?: string; username?: string }[];
}

/** Trello board JSON (Menu → Print, export and share → Export as JSON). Open cards only. */
export function rowsFromTrello(json: unknown): SourceRow[] | null {
  const b = json as TrelloExport;
  if (!b || typeof b !== "object" || !Array.isArray(b.cards) || !Array.isArray(b.lists))
    return null;
  const lists = new Map(b.lists.map((l) => [l.id, l]));
  const members = new Map((b.members ?? []).map((m) => [m.id, m.fullName || m.username || ""]));
  return b.cards
    .filter((c) => !c.closed && !lists.get(c.idList ?? "")?.closed)
    .map((c) => ({
      title: (c.name ?? "").trim(),
      description: (c.desc ?? "").trim(),
      status: c.dueComplete ? "Done" : (lists.get(c.idList ?? "")?.name ?? "").trim(),
      priority: "",
      due: c.due ?? "",
      assignees: (c.idMembers ?? []).map((id) => members.get(id) ?? "").filter(Boolean),
      labels: (c.labels ?? []).map((l) => (l.name || l.color || "").trim()).filter(Boolean),
    }));
}

const PRIORITY_WORDS: Record<string, "URGENT" | "HIGH" | "MEDIUM" | "LOW"> = {
  urgent: "URGENT",
  critical: "URGENT",
  highest: "URGENT",
  p0: "URGENT",
  p1: "HIGH",
  high: "HIGH",
  p2: "MEDIUM",
  medium: "MEDIUM",
  normal: "MEDIUM",
  p3: "LOW",
  low: "LOW",
  lowest: "LOW",
};
export const parsePriority = (v: string) => PRIORITY_WORDS[v.trim().toLowerCase()] ?? null;

/**
 * A due date as YYYY-MM-DD, or null. Accepts ISO dates and timestamps, and long-form dates
 * like Notion's "December 3, 2026". Slash dates are ambiguous (3/12 or 12/3), so we refuse
 * them rather than guess.
 */
export function parseDue(v: string): string | null {
  const s = v.trim();
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return Number.isNaN(Date.parse(s)) ? null : s;
  if (/^\d{4}-\d{2}-\d{2}T/.test(s)) {
    const d = new Date(s);
    return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
  }
  // Notion ranges look like "December 3, 2026 → December 5, 2026": take the end.
  const end = s.split("→").pop()!.trim();
  if (/^[A-Za-z]+ \d{1,2}, \d{4}/.test(end)) {
    const d = new Date(`${end.replace(/ \d{1,2}:\d{2}.*$/, "")} UTC`);
    return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
  }
  return null;
}

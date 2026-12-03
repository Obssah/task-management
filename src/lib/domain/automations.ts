/**
 * Automation rules (SPEC.md §10): "when <event>, if <all conditions>, do <actions>". Pure
 * validation and matching, shared by the editor and the worker. Actions run through the normal
 * task services as the rule's owner, so a rule can never do what its owner couldn't.
 */
import { isEventName, type EventName } from "./integration-events";

export const PRIORITIES = ["URGENT", "HIGH", "MEDIUM", "LOW"] as const;
export type PriorityName = (typeof PRIORITIES)[number];

/** Chains stop at this depth: a rule triggered by a rule triggered by a rule (§10). */
export const MAX_DEPTH = 3;
export const MAX_CONDITIONS = 10;
export const MAX_ACTIONS = 5;

export type Condition =
  | { field: "priority"; op: "is" | "is_not"; value: PriorityName }
  | { field: "status"; op: "is" | "is_not"; value: string }
  | { field: "project"; op: "is" | "is_not"; value: string }
  | { field: "assignee"; op: "includes" | "excludes"; value: string }
  | { field: "assignee"; op: "is_empty" }
  | { field: "label"; op: "includes" | "excludes"; value: string }
  | { field: "title"; op: "contains"; value: string };

export type Action =
  | { type: "set_status"; statusId: string; reason?: string }
  | { type: "set_priority"; priority: PriorityName }
  | { type: "add_assignee"; userId: string }
  | { type: "add_label"; label: string }
  | { type: "set_due_in_days"; days: number }
  | { type: "comment"; text: string };

export interface Rule {
  trigger: EventName;
  conditions: Condition[];
  actions: Action[];
}

/** What conditions are tested against: the task as the owner sees it after the change. */
export interface TaskFacts {
  priority: string;
  statusId: string;
  projectId: string;
  assigneeIds: string[];
  labels: string[];
  title: string;
}

type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };
const str = (v: unknown, max = 200) =>
  typeof v === "string" && v.trim() && v.length <= max ? v.trim() : null;

function parseCondition(c: unknown): Condition | string {
  const o = (c ?? {}) as Record<string, unknown>;
  switch (o.field) {
    case "priority":
      if ((o.op === "is" || o.op === "is_not") && PRIORITIES.includes(o.value as PriorityName))
        return { field: "priority", op: o.op, value: o.value as PriorityName };
      return "Pick a priority.";
    case "status":
    case "project": {
      const v = str(o.value, 64);
      if ((o.op === "is" || o.op === "is_not") && v) return { field: o.field, op: o.op, value: v };
      return o.field === "status" ? "Pick a status." : "Pick a project.";
    }
    case "assignee":
      if (o.op === "is_empty") return { field: "assignee", op: "is_empty" };
      if ((o.op === "includes" || o.op === "excludes") && str(o.value, 64))
        return { field: "assignee", op: o.op, value: str(o.value, 64)! };
      return "Pick a person.";
    case "label":
      if ((o.op === "includes" || o.op === "excludes") && str(o.value, 50))
        return { field: "label", op: o.op, value: str(o.value, 50)! };
      return "Name the label.";
    case "title":
      if (o.op === "contains" && str(o.value, 200))
        return { field: "title", op: "contains", value: str(o.value, 200)! };
      return "Enter the text to look for.";
    default:
      return "Unknown condition.";
  }
}

function parseAction(a: unknown): Action | string {
  const o = (a ?? {}) as Record<string, unknown>;
  switch (o.type) {
    case "set_status": {
      const id = str(o.statusId, 64);
      if (!id) return "Pick a status.";
      const reason = str(o.reason, 500);
      return reason
        ? { type: "set_status", statusId: id, reason }
        : { type: "set_status", statusId: id };
    }
    case "set_priority":
      return PRIORITIES.includes(o.priority as PriorityName)
        ? { type: "set_priority", priority: o.priority as PriorityName }
        : "Pick a priority.";
    case "add_assignee":
      return str(o.userId, 64)
        ? { type: "add_assignee", userId: str(o.userId, 64)! }
        : "Pick a person.";
    case "add_label":
      return str(o.label, 50) ? { type: "add_label", label: str(o.label, 50)! } : "Name the label.";
    case "set_due_in_days": {
      const d = Number(o.days);
      return Number.isInteger(d) && d >= 0 && d <= 365
        ? { type: "set_due_in_days", days: d }
        : "Due date must be 0–365 days ahead.";
    }
    case "comment":
      return str(o.text, 2000)
        ? { type: "comment", text: str(o.text, 2000)! }
        : "Write the comment.";
    default:
      return "Unknown action.";
  }
}

export function parseRule(input: {
  trigger: unknown;
  conditions: unknown;
  actions: unknown;
}): Parsed<Rule> {
  if (typeof input.trigger !== "string" || !isEventName(input.trigger))
    return { ok: false, error: "Pick what starts the rule." };
  const cs = Array.isArray(input.conditions) ? input.conditions : [];
  const as = Array.isArray(input.actions) ? input.actions : [];
  if (cs.length > MAX_CONDITIONS)
    return { ok: false, error: `Up to ${MAX_CONDITIONS} conditions.` };
  if (!as.length) return { ok: false, error: "Add at least one action." };
  if (as.length > MAX_ACTIONS) return { ok: false, error: `Up to ${MAX_ACTIONS} actions.` };
  const conditions: Condition[] = [];
  for (const c of cs) {
    const p = parseCondition(c);
    if (typeof p === "string") return { ok: false, error: p };
    conditions.push(p);
  }
  const actions: Action[] = [];
  for (const a of as) {
    const p = parseAction(a);
    if (typeof p === "string") return { ok: false, error: p };
    actions.push(p);
  }
  return { ok: true, value: { trigger: input.trigger, conditions, actions } };
}

export function matches(conditions: Condition[], t: TaskFacts): boolean {
  const lower = (s: string) => s.toLowerCase();
  return conditions.every((c) => {
    switch (c.field) {
      case "priority":
        return (t.priority === c.value) === (c.op === "is");
      case "status":
        return (t.statusId === c.value) === (c.op === "is");
      case "project":
        return (t.projectId === c.value) === (c.op === "is");
      case "assignee":
        if (c.op === "is_empty") return t.assigneeIds.length === 0;
        return t.assigneeIds.includes(c.value) === (c.op === "includes");
      case "label":
        return t.labels.some((l) => lower(l) === lower(c.value)) === (c.op === "includes");
      case "title":
        return lower(t.title).includes(lower(c.value));
    }
  });
}

import { describe, expect, it } from "vitest";
import {
  MAX_CONDITIONS,
  matches,
  parseRule,
  type Condition,
  type TaskFacts,
} from "@/lib/domain/automations";

const action = { type: "add_label", label: "x" };
const withCondition = (c: unknown) =>
  parseRule({ trigger: "task.created", conditions: [c], actions: [action] });
const withAction = (a: unknown) =>
  parseRule({ trigger: "task.created", conditions: [], actions: [a] });

describe("automation conditions §10: each kind parses, and refuses with its own message", () => {
  it.each([
    [{ field: "priority", op: "is_not", value: "LOW" }],
    [{ field: "status", op: "is", value: " s1 " }],
    [{ field: "project", op: "is_not", value: "p1" }],
    [{ field: "assignee", op: "is_empty" }],
    [{ field: "assignee", op: "includes", value: "u1" }],
    [{ field: "label", op: "excludes", value: "Hot" }],
    [{ field: "title", op: "contains", value: "login" }],
  ])("accepts %j", (c) => {
    const r = withCondition(c);
    expect(r.ok).toBe(true);
  });

  it("trims the values it keeps", () => {
    const r = withCondition({ field: "status", op: "is", value: " s1 " });
    expect(r.ok && r.value.conditions).toEqual([{ field: "status", op: "is", value: "s1" }]);
  });

  it.each([
    [{ field: "priority", op: "is", value: "SOMEDAY" }, "Pick a priority."],
    [{ field: "status", op: "is", value: "" }, "Pick a status."],
    [{ field: "project", op: "contains", value: "p1" }, "Pick a project."],
    [{ field: "assignee", op: "includes", value: "   " }, "Pick a person."],
    [{ field: "label", op: "includes", value: "x".repeat(51) }, "Name the label."],
    [{ field: "title", op: "is", value: "login" }, "Enter the text to look for."],
    [null, "Unknown condition."],
  ])("refuses %j", (c, error) => {
    expect(withCondition(c)).toEqual({ ok: false, error });
  });

  it("refuses more than the condition limit", () => {
    const conditions = Array(MAX_CONDITIONS + 1).fill({ field: "assignee", op: "is_empty" });
    expect(parseRule({ trigger: "task.created", conditions, actions: [action] })).toEqual({
      ok: false,
      error: `Up to ${MAX_CONDITIONS} conditions.`,
    });
  });

  it("treats missing lists as empty and a non-string trigger as missing", () => {
    expect(parseRule({ trigger: 7, conditions: [], actions: [action] })).toEqual({
      ok: false,
      error: "Pick what starts the rule.",
    });
    expect(parseRule({ trigger: "task.created", conditions: "x", actions: null })).toEqual({
      ok: false,
      error: "Add at least one action.",
    });
  });
});

describe("automation actions §10", () => {
  it.each([
    [
      { type: "set_status", statusId: "s2" },
      { type: "set_status", statusId: "s2" },
    ],
    [
      { type: "set_status", statusId: "s2", reason: " Waiting on design " },
      { type: "set_status", statusId: "s2", reason: "Waiting on design" },
    ],
    [
      { type: "set_priority", priority: "HIGH" },
      { type: "set_priority", priority: "HIGH" },
    ],
    [
      { type: "add_assignee", userId: "u1" },
      { type: "add_assignee", userId: "u1" },
    ],
    [
      { type: "set_due_in_days", days: "0" },
      { type: "set_due_in_days", days: 0 },
    ],
    [
      { type: "comment", text: "Please check" },
      { type: "comment", text: "Please check" },
    ],
  ])("keeps %j", (input, kept) => {
    const r = withAction(input);
    expect(r.ok && r.value.actions).toEqual([kept]);
  });

  it.each([
    [{ type: "set_status" }, "Pick a status."],
    [{ type: "set_priority", priority: "NOW" }, "Pick a priority."],
    [{ type: "add_assignee", userId: "" }, "Pick a person."],
    [{ type: "add_label", label: 5 }, "Name the label."],
    [{ type: "set_due_in_days", days: 1.5 }, "Due date must be 0–365 days ahead."],
    [{ type: "set_due_in_days", days: -1 }, "Due date must be 0–365 days ahead."],
    [{ type: "comment", text: "x".repeat(2001) }, "Write the comment."],
    [{ type: "delete_task" }, "Unknown action."],
    [undefined, "Unknown action."],
  ])("refuses %j", (a, error) => {
    expect(withAction(a)).toEqual({ ok: false, error });
  });
});

describe("automation matching §10", () => {
  const facts: TaskFacts = {
    priority: "LOW",
    statusId: "s1",
    projectId: "p1",
    assigneeIds: [],
    labels: ["Bug"],
    title: "Export report",
  };
  it.each<[Condition, boolean]>([
    [{ field: "priority", op: "is", value: "LOW" }, true],
    [{ field: "status", op: "is_not", value: "s1" }, false],
    [{ field: "status", op: "is_not", value: "s2" }, true],
    [{ field: "project", op: "is", value: "p1" }, true],
    [{ field: "assignee", op: "is_empty" }, true],
    [{ field: "assignee", op: "includes", value: "u1" }, false],
    [{ field: "label", op: "excludes", value: "BUG" }, false],
    [{ field: "label", op: "includes", value: "feature" }, false],
    [{ field: "title", op: "contains", value: "import" }, false],
  ])("%j → %s", (c, expected) => {
    expect(matches([c], facts)).toBe(expected);
  });
});

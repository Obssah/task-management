import { describe, expect, it } from "vitest";
import { matches, parseRule, type TaskFacts } from "@/lib/domain/automations";
import { eventFor } from "@/lib/domain/integration-events";

const facts: TaskFacts = {
  priority: "URGENT",
  statusId: "s1",
  projectId: "p1",
  assigneeIds: ["u1"],
  labels: ["Hot"],
  title: "Fix login page",
};

describe("automation rules", () => {
  it("parses a valid rule and refuses unknown or empty parts", () => {
    const ok = parseRule({
      trigger: "task.created",
      conditions: [{ field: "priority", op: "is", value: "URGENT" }],
      actions: [{ type: "set_due_in_days", days: 2 }],
    });
    expect(ok.ok).toBe(true);
    expect(
      parseRule({
        trigger: "task.exploded",
        conditions: [],
        actions: [{ type: "add_label", label: "x" }],
      }).ok,
    ).toBe(false);
    expect(parseRule({ trigger: "task.created", conditions: [], actions: [] }).ok).toBe(false);
    expect(
      parseRule({
        trigger: "task.created",
        conditions: [{ field: "colour" }],
        actions: [{ type: "add_label", label: "x" }],
      }).ok,
    ).toBe(false);
    expect(
      parseRule({
        trigger: "task.created",
        conditions: [],
        actions: [{ type: "set_due_in_days", days: 999 }],
      }).ok,
    ).toBe(false);
    expect(
      parseRule({
        trigger: "task.created",
        conditions: [],
        actions: Array(6).fill({ type: "add_label", label: "x" }),
      }).ok,
    ).toBe(false);
  });

  it("drops unknown keys, so stored rules hold only what the engine understands", () => {
    const r = parseRule({
      trigger: "task.created",
      conditions: [],
      actions: [{ type: "add_label", label: " x ", sneaky: "drop table" }],
    });
    expect(r.ok && r.value.actions).toEqual([{ type: "add_label", label: "x" }]);
  });

  it("matches only when every condition holds", () => {
    expect(matches([], facts)).toBe(true);
    expect(matches([{ field: "priority", op: "is", value: "URGENT" }], facts)).toBe(true);
    expect(matches([{ field: "priority", op: "is_not", value: "URGENT" }], facts)).toBe(false);
    expect(matches([{ field: "label", op: "includes", value: "hot" }], facts)).toBe(true);
    expect(matches([{ field: "assignee", op: "is_empty" }], facts)).toBe(false);
    expect(matches([{ field: "assignee", op: "excludes", value: "u2" }], facts)).toBe(true);
    expect(matches([{ field: "title", op: "contains", value: "LOGIN" }], facts)).toBe(true);
    expect(
      matches(
        [
          { field: "status", op: "is", value: "s1" },
          { field: "project", op: "is", value: "p2" },
        ],
        facts,
      ),
    ).toBe(false);
  });

  it("public event names are mapped from audit actions, and internal ones stay internal", () => {
    expect(eventFor("task.move")).toBe("task.status_changed");
    expect(eventFor("comment.create")).toBe("comment.created");
    expect(eventFor("auth.login")).toBeNull();
    expect(eventFor("webhook.create")).toBeNull();
  });
});

import { describe, expect, it } from "vitest";
import { resolveTracking, trackingAppliesToTask } from "@/lib/domain/tracking";

describe("tracking precedence §5.1", () => {
  it("global is only a default", () => {
    expect(
      resolveTracking({ global: "OFF", workspace: "ON", user: "INHERIT", task: "INHERIT" }),
    ).toEqual({
      on: true,
      decidedBy: "workspace",
    });
  });
  it("task beats user beats workspace", () => {
    expect(
      resolveTracking({ global: "ON", workspace: "ON", user: "OFF", task: "INHERIT" }).on,
    ).toBe(false);
    expect(
      resolveTracking({ global: "ON", workspace: "OFF", user: "OFF", task: "REQUIRED" }),
    ).toEqual({
      on: true,
      decidedBy: "task",
    });
  });
  it("all inherit falls to global", () => {
    expect(
      resolveTracking({ global: "ON", workspace: "INHERIT", user: "INHERIT", task: "INHERIT" })
        .decidedBy,
    ).toBe("global");
  });
  it("multi-assignee: applies if ON for any assignee", () => {
    const base = { global: "OFF", workspace: "INHERIT", task: "INHERIT" } as const;
    expect(trackingAppliesToTask(base, ["OFF", "ON"])).toBe(true);
    expect(trackingAppliesToTask(base, ["OFF", "INHERIT"])).toBe(false);
  });
});

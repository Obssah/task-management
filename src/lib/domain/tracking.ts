/** Time-tracking precedence (SPEC.md §5.1): Task > User > Workspace > Global. */
export type OnOffInherit = "ON" | "OFF" | "INHERIT";
export type TaskSetting = "REQUIRED" | "NOT_REQUIRED" | "INHERIT";

export interface TrackingInputs {
  global: "ON" | "OFF";
  workspace: OnOffInherit;
  user: OnOffInherit;
  task: TaskSetting;
}

export interface TrackingResult {
  on: boolean;
  decidedBy: "task" | "user" | "workspace" | "global";
}

export function resolveTracking(i: TrackingInputs): TrackingResult {
  if (i.task !== "INHERIT") return { on: i.task === "REQUIRED", decidedBy: "task" };
  if (i.user !== "INHERIT") return { on: i.user === "ON", decidedBy: "user" };
  if (i.workspace !== "INHERIT") return { on: i.workspace === "ON", decidedBy: "workspace" };
  return { on: i.global === "ON", decidedBy: "global" };
}

/** For a task with several assignees, tracking applies if it resolves ON for any of them. */
export function trackingAppliesToTask(
  base: Omit<TrackingInputs, "user">,
  assigneeSettings: readonly OnOffInherit[],
): boolean {
  if (assigneeSettings.length === 0) return resolveTracking({ ...base, user: "INHERIT" }).on;
  return assigneeSettings.some((user) => resolveTracking({ ...base, user }).on);
}

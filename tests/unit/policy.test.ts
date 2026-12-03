import { describe, expect, it } from "vitest";
import {
  can,
  notFoundFor,
  type Actor,
  type OrgRole,
  type TaskResource,
  type Visibility,
  type WorkspaceResource,
  type WorkspaceRole,
} from "@/lib/auth/policy";

const ORG = "org-1";
const ws = (visibility: Visibility, id = `ws-${visibility}`): WorkspaceResource => ({
  kind: "workspace",
  id,
  orgId: ORG,
  visibility,
});
const actor = (
  orgRole: OrgRole,
  memberships: Record<string, WorkspaceRole> = {},
  extra: Partial<Actor> = {},
): Actor => ({
  id: "u1",
  orgId: ORG,
  orgRole,
  active: true,
  memberships: new Map(Object.entries(memberships)),
  ...extra,
});
const task = (w: WorkspaceResource, assigneeIds: string[] = []): TaskResource => ({
  kind: "task",
  orgId: ORG,
  workspace: w,
  projectId: "p1",
  assigneeIds,
});

describe("policy §1–2", () => {
  const restricted = ws("RESTRICTED");

  it.each<OrgRole>(["SUPER_ADMIN", "ADMIN", "MEMBER", "GUEST"])(
    "%s without membership cannot see a restricted workspace or its tasks",
    (role) => {
      const a = actor(role);
      expect(can(a, "workspace.view", restricted)).toBe(false);
      expect(can(a, "task.view", task(restricted))).toBe(false);
      expect(notFoundFor(a, task(restricted))).toBe(true);
    },
  );

  it("only the Super Admin manages restricted membership", () => {
    expect(can(actor("SUPER_ADMIN"), "workspace.manageMembers", restricted)).toBe(true);
    expect(can(actor("ADMIN"), "workspace.manageMembers", restricted)).toBe(false);
    expect(
      can(actor("MEMBER", { [restricted.id]: "MANAGER" }), "workspace.manageMembers", restricted),
    ).toBe(false);
  });

  it("members of a restricted workspace see it", () => {
    expect(can(actor("MEMBER", { [restricted.id]: "MEMBER" }), "task.view", task(restricted))).toBe(
      true,
    );
  });

  it("public is visible to members, not guests", () => {
    const pub = ws("PUBLIC");
    expect(can(actor("MEMBER"), "workspace.view", pub)).toBe(true);
    expect(can(actor("MEMBER"), "workspace.join", pub)).toBe(true);
    expect(can(actor("GUEST"), "workspace.view", pub)).toBe(false);
  });

  it("private is visible to members and admins only", () => {
    const priv = ws("PRIVATE");
    expect(can(actor("MEMBER"), "workspace.view", priv)).toBe(false);
    expect(can(actor("ADMIN"), "workspace.view", priv)).toBe(true);
    expect(can(actor("MEMBER", { [priv.id]: "VIEWER" }), "task.edit", task(priv))).toBe(false);
    expect(can(actor("MEMBER", { [priv.id]: "MEMBER" }), "task.edit", task(priv))).toBe(true);
  });

  it("guests see only invited projects, read-only", () => {
    const pub = ws("PUBLIC");
    const g = actor("GUEST", {}, { guestProjects: new Set(["p1"]) });
    expect(can(g, "task.view", task(pub))).toBe(true);
    expect(can(g, "task.edit", task(pub))).toBe(false);
  });

  it("deactivated users and other orgs are denied", () => {
    expect(can(actor("SUPER_ADMIN", {}, { active: false }), "workspace.view", ws("PUBLIC"))).toBe(
      false,
    );
    expect(can(actor("SUPER_ADMIN", {}, { orgId: "other" }), "workspace.view", ws("PUBLIC"))).toBe(
      false,
    );
  });

  it("assignees never see private manager comments, whatever their role", () => {
    const priv = ws("PRIVATE");
    const mgr = actor("ADMIN", { [priv.id]: "MANAGER" });
    expect(can(mgr, "task.viewPrivateManagerComments", task(priv, ["u1"]))).toBe(false);
    expect(can(mgr, "task.viewPrivateManagerComments", task(priv, ["u2"]))).toBe(true);
  });

  it("reporting managers see private comments and set follow-ups only on tasks they can see (§1.2, §7.2)", () => {
    const pub = ws("PUBLIC");
    const res = ws("RESTRICTED");
    const member = actor("MEMBER", { [pub.id]: "MEMBER" });
    const reportsTo = (w: WorkspaceResource, assignees = ["u2"]) => ({
      ...task(w, assignees),
      assigneeManagerIds: ["u1"],
    });
    expect(can(member, "task.viewPrivateManagerComments", reportsTo(pub))).toBe(true);
    expect(can(member, "task.manageFollowUps", reportsTo(pub))).toBe(true);
    expect(can(member, "task.writeManagerComment", reportsTo(pub))).toBe(true);
    // Not their report's task: nothing.
    expect(can(member, "task.manageFollowUps", task(pub, ["u2"]))).toBe(false);
    expect(can(member, "task.viewPrivateManagerComments", task(pub, ["u2"]))).toBe(false);
    // The reporting line grants no access to a restricted workspace they are not in.
    expect(can(member, "task.viewPrivateManagerComments", reportsTo(res))).toBe(false);
    expect(can(member, "task.manageFollowUps", reportsTo(res))).toBe(false);
    // Still never when they are an assignee themselves.
    expect(can(member, "task.viewPrivateManagerComments", reportsTo(pub, ["u1", "u2"]))).toBe(
      false,
    );
  });

  it("commenting follows editing; viewers and guests read only", () => {
    const pub = ws("PUBLIC");
    expect(can(actor("MEMBER", { [pub.id]: "MEMBER" }), "task.comment", task(pub))).toBe(true);
    expect(can(actor("MEMBER", { [pub.id]: "VIEWER" }), "task.comment", task(pub))).toBe(false);
    expect(can(actor("GUEST"), "task.comment", task(pub))).toBe(false);
    expect(can(actor("ADMIN"), "task.comment", task(pub))).toBe(true);
  });

  it("only managers and admins set tracking overrides", () => {
    const pub = ws("PUBLIC");
    expect(
      can(actor("MEMBER", { [pub.id]: "MEMBER" }), "task.setTrackingOverride", task(pub)),
    ).toBe(false);
    expect(
      can(actor("MEMBER", { [pub.id]: "MANAGER" }), "task.setTrackingOverride", task(pub)),
    ).toBe(true);
  });
});

describe("policy: management and guests", () => {
  it("workspace.manage: managers and admins (not on restricted without membership)", () => {
    const pub = ws("PUBLIC");
    expect(can(actor("MEMBER", { [pub.id]: "MANAGER" }), "workspace.manage", pub)).toBe(true);
    expect(can(actor("MEMBER", { [pub.id]: "MEMBER" }), "workspace.manage", pub)).toBe(false);
    expect(can(actor("ADMIN"), "workspace.manage", pub)).toBe(true);
    expect(can(actor("ADMIN"), "workspace.manage", ws("RESTRICTED"))).toBe(false);
  });
  it("guests cannot see workspaces or restricted tasks even if invited to the project", () => {
    const g = actor("GUEST", {}, { guestProjects: new Set(["p1"]) });
    expect(can(g, "task.view", task(ws("RESTRICTED")))).toBe(false);
    expect(can(g, "task.view", task(ws("PUBLIC")))).toBe(true);
  });
  it("members cannot join private workspaces", () => {
    expect(can(actor("MEMBER"), "workspace.join", ws("PRIVATE"))).toBe(false);
  });
});

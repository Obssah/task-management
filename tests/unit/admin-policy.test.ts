import { describe, expect, it } from "vitest";
import {
  canChangeRole,
  canDeactivate,
  canInvite,
  canReactivate,
  canSetManager,
  type Subject,
} from "@/lib/auth/admin-policy";
import type { OrgRole } from "@/lib/auth/policy";

const s = (id: string, orgRole: OrgRole, active = true): Subject => ({ id, orgRole, active });
const SA = s("sa", "SUPER_ADMIN");
const AD = s("ad", "ADMIN");
const ME = s("me", "MEMBER");
const GU = s("gu", "GUEST");

describe("admin rules §1.2 / §1.5", () => {
  it("invites", () => {
    expect(canInvite("ADMIN", "MEMBER").ok).toBe(true);
    expect(canInvite("ADMIN", "GUEST").ok).toBe(true);
    expect(canInvite("ADMIN", "ADMIN").ok).toBe(false);
    expect(canInvite("SUPER_ADMIN", "ADMIN").ok).toBe(true);
    expect(canInvite("MEMBER", "MEMBER").ok).toBe(false);
  });

  it("role changes: only a Super Admin touches Admin roles", () => {
    expect(canChangeRole(AD, ME, "GUEST", 1).ok).toBe(true);
    expect(canChangeRole(AD, ME, "ADMIN", 1).ok).toBe(false);
    expect(canChangeRole(AD, s("ad2", "ADMIN"), "MEMBER", 1).ok).toBe(false);
    expect(canChangeRole(SA, ME, "ADMIN", 1).ok).toBe(true);
    expect(canChangeRole(ME, GU, "MEMBER", 1).ok).toBe(false);
  });

  it("the last Super Admin cannot be demoted, deactivated, or deactivate themselves", () => {
    expect(canChangeRole(SA, SA, "ADMIN", 1)).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/at least one Super Admin/),
    });
    expect(canChangeRole(SA, SA, "ADMIN", 2).ok).toBe(true);
    expect(canDeactivate(s("sa2", "SUPER_ADMIN"), SA, 1).ok).toBe(false);
    expect(canDeactivate(s("sa2", "SUPER_ADMIN"), SA, 2).ok).toBe(true);
    expect(canDeactivate(SA, SA, 2)).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/your own/),
    });
  });

  it("deactivation: Admins handle Members and Guests only", () => {
    expect(canDeactivate(AD, ME, 1).ok).toBe(true);
    expect(canDeactivate(AD, GU, 1).ok).toBe(true);
    expect(canDeactivate(AD, s("ad2", "ADMIN"), 1).ok).toBe(false);
    expect(canDeactivate(AD, s("x", "MEMBER", false), 1).ok).toBe(false);
    expect(canReactivate(AD, s("x", "MEMBER", false)).ok).toBe(true);
    expect(canReactivate(AD, s("x", "ADMIN", false)).ok).toBe(false);
  });

  it("reporting line: no loops, no guests, no inactive managers", () => {
    expect(canSetManager("ADMIN", ME, AD, ["sa"]).ok).toBe(true);
    expect(canSetManager("ADMIN", ME, null, []).ok).toBe(true);
    expect(canSetManager("ADMIN", ME, ME, []).ok).toBe(false);
    // me manages x; making x manage me would loop.
    expect(canSetManager("ADMIN", ME, s("x", "MEMBER"), ["me", "ad", "sa"])).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/loop/),
    });
    expect(canSetManager("ADMIN", ME, GU, []).ok).toBe(false);
    expect(canSetManager("ADMIN", ME, s("x", "MEMBER", false), []).ok).toBe(false);
    expect(canSetManager("MEMBER", ME, AD, []).ok).toBe(false);
  });
});

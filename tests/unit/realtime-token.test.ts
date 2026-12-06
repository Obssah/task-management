import { describe, expect, it } from "vitest";
import { signRealtimeToken, verifyRealtimeToken } from "@/server/realtime-token";

describe("realtime token", () => {
  it("round-trips", () => {
    expect(verifyRealtimeToken(signRealtimeToken("u1", "s"), "s")).toBe("u1");
  });
  it("rejects wrong secret, tampering and expiry", () => {
    const t = signRealtimeToken("u1", "s", 60, 0);
    expect(verifyRealtimeToken(t, "other", 0)).toBeNull();
    expect(verifyRealtimeToken(t.replace(/^./, "x"), "s", 0)).toBeNull();
    expect(verifyRealtimeToken(t, "s", 61_000)).toBeNull();
    expect(verifyRealtimeToken("garbage", "s")).toBeNull();
  });
  it("during a key change accepts the new and the previous secret, and nothing else", () => {
    const keys = ["new", "old"] as const;
    expect(verifyRealtimeToken(signRealtimeToken("u1", "new"), keys)).toBe("u1");
    expect(verifyRealtimeToken(signRealtimeToken("u2", "old"), keys)).toBe("u2");
    expect(verifyRealtimeToken(signRealtimeToken("u3", "other"), keys)).toBeNull();
    const expired = signRealtimeToken("u4", "old", 60, 0);
    expect(verifyRealtimeToken(expired, keys, 61_000)).toBeNull();
  });
  it("ignores empty keys, so an unset previous secret never matches", () => {
    expect(verifyRealtimeToken(signRealtimeToken("u1", ""), ["s", ""])).toBeNull();
    expect(verifyRealtimeToken(signRealtimeToken("u1", "s"), [])).toBeNull();
  });
});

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
});

import { describe, expect, it } from "vitest";
import {
  clock,
  dayLabel,
  deviceKind,
  flagText,
  instantOn,
  mins,
  shiftMonth,
} from "@/lib/attendance-view";

const TZ = "Africa/Addis_Ababa";

describe("attendance screens: times and words", () => {
  it("shows times where the person works, not where the viewer is", () => {
    expect(clock("2026-12-14T05:57:00Z", TZ)).toBe("08:57");
    expect(clock(new Date("2026-12-14T21:05:00Z"), TZ)).toBe("00:05");
  });

  it("turns a typed time into the right instant, also after midnight and across a clock change", () => {
    expect(instantOn("2026-12-14", "08:57", false, TZ)).toBe("2026-12-14T05:57:00.000Z");
    expect(instantOn("2026-12-31", "06:00", true, TZ)).toBe("2027-01-01T03:00:00.000Z");
    // Berlin's clocks go forward in the night of 28 March 2027.
    expect(instantOn("2027-03-27", "06:00", true, "Europe/Berlin")).toBe(
      "2027-03-28T04:00:00.000Z",
    );
  });

  it("moves between months and names days", () => {
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(shiftMonth("2027-01", -1)).toBe("2026-12");
    expect(dayLabel("2026-12-14")).toBe("Mon, Dec 14");
  });

  it("keeps empty minutes quiet and explains every flag", () => {
    expect(mins(0)).toBe("");
    expect(mins(465)).toBe("7h 45m");
    expect(flagText("long_lunch")).toBe("Long lunch");
    expect(flagText("something_new")).toBe("something_new");
  });
});

describe("what a phone was registered from", () => {
  it("tells phones from computers, so the manager can spot a laptop", () => {
    const kind = (ua: string | null) => deviceKind(ua);
    expect(kind("Mozilla/5.0 (Linux; Android 15; Pixel 7) Chrome/153 Mobile")).toEqual({
      name: "Android phone",
      phone: true,
    });
    expect(kind("Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X)").name).toBe("iPhone");
    expect(kind("Mozilla/5.0 (iPad; CPU OS 19_0 like Mac OS X)").phone).toBe(false);
    expect(kind("Mozilla/5.0 (Windows NT 10.0; Win64; x64)").phone).toBe(false);
    expect(kind("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)").name).toBe("Mac");
    expect(kind(null)).toEqual({ name: "Unknown device", phone: false });
  });
});

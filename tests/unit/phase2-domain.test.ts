import { describe, expect, it } from "vitest";
import { validateFieldValue } from "@/lib/domain/custom-fields";
import { createsCycle, depthOf } from "@/lib/domain/graph";
import { describeRule, nextOccurrence, parseRule } from "@/lib/domain/recurrence";
import { docFromText, keepMentions, mentionIds, sanitizeDoc } from "@/lib/domain/rich-text";

describe("recurrence §3.4", () => {
  it("daily", () => {
    expect(nextOccurrence("2026-12-31", { freq: "DAILY", interval: 1 })).toBe("2027-01-01");
    expect(nextOccurrence("2026-12-02", { freq: "DAILY", interval: 3 })).toBe("2026-12-05");
  });
  it("weekly on listed weekdays", () => {
    const rule = { freq: "WEEKLY", interval: 1, weekdays: [1, 3, 5] } as const; // Mon Wed Fri
    expect(nextOccurrence("2026-11-30", rule)).toBe("2026-12-02"); // Mon → Wed
    expect(nextOccurrence("2026-12-04", rule)).toBe("2026-12-07"); // Fri → next Mon
    expect(nextOccurrence("2026-12-04", { ...rule, interval: 2 })).toBe("2026-12-14"); // Fri → Mon in 2 weeks
  });
  it("weekly with no weekdays keeps the same weekday", () => {
    expect(nextOccurrence("2026-12-02", { freq: "WEEKLY", interval: 1 })).toBe("2026-12-09");
  });
  it("monthly clamps to the month’s length", () => {
    expect(nextOccurrence("2026-01-31", { freq: "MONTHLY", interval: 1, monthDay: 31 })).toBe(
      "2026-02-28",
    );
    expect(nextOccurrence("2026-02-28", { freq: "MONTHLY", interval: 1, monthDay: 31 })).toBe(
      "2026-03-31",
    );
    expect(nextOccurrence("2026-11-15", { freq: "MONTHLY", interval: 3 })).toBe("2027-02-15");
  });
  it("parses and rejects rules", () => {
    expect(parseRule({ freq: "WEEKLY", interval: 1, weekdays: [5, 1, 9, 1] })).toEqual({
      freq: "WEEKLY",
      interval: 1,
      weekdays: [1, 5],
    });
    expect(parseRule({ freq: "HOURLY", interval: 1 })).toBeNull();
    expect(parseRule({ freq: "DAILY", interval: 0 })).toBeNull();
    expect(describeRule({ freq: "WEEKLY", interval: 2, weekdays: [1, 3] })).toBe(
      "Every 2 weeks on Mon, Wed",
    );
  });
});

describe("rich text sanitising", () => {
  it("keeps allowed structure and extracts text", () => {
    const r = sanitizeDoc({
      type: "doc",
      content: [
        { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Goal" }] },
        {
          type: "paragraph",
          content: [{ type: "text", text: "Ship it", marks: [{ type: "bold" }] }],
        },
      ],
    });
    expect(r).toMatchObject({ ok: true, text: "Goal\nShip it" });
  });
  it("drops unknown nodes, scripts and javascript: links", () => {
    const r = sanitizeDoc({
      type: "doc",
      content: [
        { type: "iframe", attrs: { src: "https://evil" } },
        {
          type: "paragraph",
          attrs: { onclick: "x" },
          content: [
            {
              type: "text",
              text: "click",
              marks: [{ type: "link", attrs: { href: "javascript:alert(1)" } }],
            },
            {
              type: "text",
              text: " safe",
              marks: [{ type: "link", attrs: { href: "https://example.com" } }, { type: "script" }],
            },
          ],
        },
      ],
    });
    expect(r.ok).toBe(true);
    const json = JSON.stringify(r.ok && r.doc);
    expect(json).not.toMatch(/iframe|javascript|onclick|script/);
    expect(json).toContain("https://example.com/");
    expect(json).toContain("noopener");
  });
  it("empty documents become null; huge ones are refused", () => {
    expect(sanitizeDoc({ type: "doc", content: [{ type: "paragraph" }] })).toEqual({
      ok: true,
      doc: null,
      text: "",
    });
    expect(
      sanitizeDoc({
        type: "doc",
        content: [{ type: "paragraph", content: [{ type: "text", text: "x".repeat(300_000) }] }],
      }).ok,
    ).toBe(false);
    expect(sanitizeDoc({ type: "paragraph" }).ok).toBe(false);
  });
  it("docFromText", () => {
    expect(sanitizeDoc(docFromText("a\n\nb"))).toMatchObject({ ok: true, text: "a\nb" });
  });
});

describe("dependency cycles and depth", () => {
  const graph: Record<string, string[]> = { b: ["a"], c: ["b"] }; // a blocks b, b blocks c
  const blockersOf = async (id: string) => graph[id] ?? [];
  it("refuses cycles and self-links", async () => {
    expect(await createsCycle("c", "a", blockersOf)).toBe(true); // c blocks a would loop a→b→c→a
    expect(await createsCycle("a", "a", blockersOf)).toBe(true);
    expect(await createsCycle("a", "c", blockersOf)).toBe(false);
  });
  it("measures depth and detects loops", async () => {
    const parent: Record<string, string | null> = { a: null, b: "a", c: "b" };
    expect(await depthOf("c", async (id) => parent[id] ?? null)).toBe(3);
    const loop: Record<string, string> = { x: "y", y: "x" };
    await expect(depthOf("x", async (id) => loop[id] ?? null)).rejects.toThrow(/loop/);
  });
});

describe("custom field values", () => {
  const opts = [
    { id: "o1", label: "One" },
    { id: "o2", label: "Two" },
  ];
  it.each([
    ["NUMBER", "1,250.5", 1250.5],
    ["CHECKBOX", true, true],
    ["DATE", "2026-12-24", "2026-12-24"],
    ["URL", "https://example.com/x", "https://example.com/x"],
    ["SELECT", "o2", "o2"],
    ["MULTI_SELECT", ["o1", "o2", "o1"], ["o1", "o2"]],
    ["TEXT", "  hi  ", "hi"],
  ] as const)("%s accepts %j", (type, raw, value) => {
    expect(validateFieldValue(type, opts, raw)).toEqual({ ok: true, value });
  });
  it.each([
    ["NUMBER", "abc"],
    ["URL", "javascript:alert(1)"],
    ["SELECT", "o9"],
    ["DATE", "24/12/2026"],
  ] as const)("%s rejects %j", (type, raw) => {
    expect(validateFieldValue(type, opts, raw).ok).toBe(false);
  });
  it("person must be a member", () => {
    expect(validateFieldValue("PERSON", [], "u1", (id) => id === "u1").ok).toBe(true);
    expect(validateFieldValue("PERSON", [], "u2", (id) => id === "u1").ok).toBe(false);
  });
});

import { parseDuration } from "@/lib/utils";
describe("parseDuration", () => {
  it.each([
    ["2h 30m", 150],
    ["2.5h", 150],
    ["90m", 90],
    ["1:30", 90],
    ["45", 45],
    ["1d", 480],
    ["1 hour 15 min", 75],
  ])("%s → %d", (s, n) => expect(parseDuration(s)).toBe(n));
  it.each(["", "soon", "2x", "h"])("rejects %j", (s) => expect(parseDuration(s)).toBeNull());
});

describe("mentions in rich text (§7.1)", () => {
  const A = "11111111-1111-4111-8111-111111111111";
  const B = "22222222-2222-4222-8222-222222222222";
  const doc = {
    type: "doc",
    content: [
      {
        type: "paragraph",
        content: [
          { type: "mention", attrs: { id: A, label: "Ana" } },
          { type: "text", text: " and " },
          { type: "mention", attrs: { id: B, label: "Ben" } },
          { type: "mention", attrs: { id: "not-a-uuid", label: "Eve" } },
          { type: "mention", attrs: { id: A, label: "Ana" } },
        ],
      },
    ],
  };
  it("keeps valid mentions, turns broken ones into text, lists people once", () => {
    const r = sanitizeDoc(doc);
    if (!r.ok) throw new Error(r.error);
    expect(r.text).toBe("@Ana and @Ben@Eve@Ana");
    expect(mentionIds(r.doc)).toEqual([A, B]);
    const kept = keepMentions(r.doc!, new Set([A]));
    expect(mentionIds(kept)).toEqual([A]);
    expect(JSON.stringify(kept)).toContain('"text":"@Ben"');
    expect(mentionIds(null)).toEqual([]);
  });
});

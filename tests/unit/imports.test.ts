import { describe, expect, it } from "vitest";
import { buildIcs, fold } from "@/lib/domain/ics";
import {
  parseCsv,
  parseDue,
  parsePriority,
  rowsFromTable,
  rowsFromTrello,
  suggestMapping,
} from "@/lib/domain/imports";

describe("CSV", () => {
  it("reads quotes, doubled quotes, newlines in cells, CRLF and a BOM", () => {
    const t = parseCsv('﻿Title,Notes\r\n"Fix ""login""","line one\nline two"\r\nShip,\r\n\r\n');
    expect(t).toEqual([
      ["Title", "Notes"],
      ['Fix "login"', "line one\nline two"],
      ["Ship", ""],
    ]);
  });

  it("guesses columns from headings, Notion included", () => {
    const m = suggestMapping(["Name", "Status", "Assign", "Due date", "Tags", "Notes"]);
    expect(m).toMatchObject({
      title: 0,
      status: 1,
      assignees: 2,
      due: 3,
      labels: 4,
      description: 5,
      priority: null,
    });
  });

  it("splits people and labels, and pulls emails out of Notion's 'Name (email)'", () => {
    const rows = rowsFromTable(
      [
        ["Name", "Assign", "Tags"],
        ["A", "Sara Tesfaye (sara@demo.test), dan@demo.test", "web; urgent"],
      ],
      { title: 0, assignees: 1, labels: 2 },
    );
    expect(rows[0]).toMatchObject({
      assignees: ["sara@demo.test", "dan@demo.test"],
      labels: ["web", "urgent"],
    });
  });
});

describe("Trello", () => {
  it("imports open cards with their list as status and complete ones as Done", () => {
    const rows = rowsFromTrello({
      lists: [
        { id: "l1", name: "Doing" },
        { id: "l2", name: "Old", closed: true },
      ],
      members: [{ id: "m1", fullName: "Sara Tesfaye" }],
      cards: [
        {
          name: "Card A",
          idList: "l1",
          idMembers: ["m1"],
          labels: [{ name: "Web" }],
          due: "2026-12-10T09:00:00.000Z",
        },
        { name: "Card B", idList: "l1", dueComplete: true },
        { name: "Archived", idList: "l1", closed: true },
        { name: "In closed list", idList: "l2" },
      ],
    });
    expect(rows!.map((r) => [r.title, r.status])).toEqual([
      ["Card A", "Doing"],
      ["Card B", "Done"],
    ]);
    expect(rows![0]).toMatchObject({ assignees: ["Sara Tesfaye"], labels: ["Web"] });
    expect(rowsFromTrello({ hello: 1 })).toBeNull();
  });
});

describe("values", () => {
  it("reads unambiguous dates only", () => {
    expect(parseDue("2026-12-31")).toBe("2026-12-31");
    expect(parseDue("2026-12-10T09:00:00.000Z")).toBe("2026-12-10");
    expect(parseDue("December 3, 2026")).toBe("2026-12-03");
    expect(parseDue("December 3, 2026 → December 5, 2026")).toBe("2026-12-05");
    expect(parseDue("03/12/2026")).toBeNull();
    expect(parseDue("soon")).toBeNull();
  });
  it("maps priority words", () => {
    expect(parsePriority("Urgent")).toBe("URGENT");
    expect(parsePriority("p2")).toBe("MEDIUM");
    expect(parsePriority("whenever")).toBeNull();
  });
});

describe("calendar feed", () => {
  it("escapes text, folds long lines at 75 octets and ends days the next day", () => {
    const ics = buildIcs(
      "Tasks",
      [
        {
          uid: "task-1@x",
          title: "WEB-1 Fix; login, now",
          url: "https://x/tasks/1",
          start: { date: "2026-12-31" },
          updatedAt: new Date("2026-12-01T00:00:00Z"),
          description: "a".repeat(200),
        },
      ],
      new Date("2026-12-03T10:00:00Z"),
    );
    expect(ics).toContain("SUMMARY:WEB-1 Fix\\; login\\, now");
    expect(ics).toContain("DTSTART;VALUE=DATE:20261231");
    expect(ics).toContain("DTEND;VALUE=DATE:20270101");
    expect(ics.split("\r\n").every((l) => Buffer.byteLength(l) <= 75)).toBe(true);
    expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
  });
  it("never splits a multi-byte character when folding", () => {
    const line = "SUMMARY:" + "é".repeat(80);
    expect(fold(line).replace(/\r\n /g, "")).toBe(line);
  });
});

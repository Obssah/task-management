/**
 * Minimal iCalendar (RFC 5545) writer for the personal due-date feed (SPEC.md §10). Text is
 * escaped and lines are folded at 75 octets so Google Calendar, Outlook and Apple Calendar all
 * read it.
 */
export interface IcsEvent {
  uid: string;
  title: string;
  url: string;
  /** All-day: YYYY-MM-DD. Timed: an instant. */
  start: { date: string } | { at: Date };
  description?: string;
  updatedAt: Date;
  done?: boolean;
}

const escape = (s: string) =>
  s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");

const stamp = (d: Date) =>
  d
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}/, "");

/** Fold to 75 octets per line, never splitting a UTF-8 character. */
export function fold(line: string): string {
  const out: string[] = [];
  let cur = "";
  let bytes = 0;
  for (const ch of line) {
    const n = Buffer.byteLength(ch);
    if (bytes + n > (out.length ? 74 : 75)) {
      out.push(cur);
      cur = "";
      bytes = 0;
    }
    cur += ch;
    bytes += n;
  }
  out.push(cur);
  return out.join("\r\n ");
}

const nextDay = (date: string) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
};

export function buildIcs(name: string, events: IcsEvent[], now = new Date()): string {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Task management//Due dates//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${escape(name)}`,
    "REFRESH-INTERVAL;VALUE=DURATION:PT1H",
    "X-PUBLISHED-TTL:PT1H",
  ];
  for (const e of events) {
    lines.push(
      "BEGIN:VEVENT",
      `UID:${e.uid}`,
      `DTSTAMP:${stamp(now)}`,
      `LAST-MODIFIED:${stamp(e.updatedAt)}`,
    );
    if ("date" in e.start) {
      const d = e.start.date.replace(/-/g, "");
      lines.push(
        `DTSTART;VALUE=DATE:${d}`,
        `DTEND;VALUE=DATE:${nextDay(e.start.date).replace(/-/g, "")}`,
      );
    } else {
      lines.push(
        `DTSTART:${stamp(e.start.at)}`,
        `DTEND:${stamp(new Date(e.start.at.getTime() + 30 * 60_000))}`,
      );
    }
    lines.push(`SUMMARY:${escape(e.done ? `✓ ${e.title}` : e.title)}`, `URL:${e.url}`);
    if (e.description) lines.push(`DESCRIPTION:${escape(e.description)}`);
    lines.push("TRANSP:TRANSPARENT", "END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return lines.map(fold).join("\r\n") + "\r\n";
}

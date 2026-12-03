/** Display formatting for KPIs (SPEC.md §9). Shared by the dashboard, scorecard and exports. */

export const fmtPct = (r: number | null, digits = 0) =>
  r === null ? "–" : `${(r * 100).toFixed(digits)}%`;

export function fmtDuration(min: number | null): string {
  if (min === null) return "–";
  if (min < 60) return `${Math.round(min)} min`;
  if (min < 60 * 24) return `${(min / 60).toFixed(min < 600 ? 1 : 0)} h`;
  const d = min / 1440;
  return `${d.toFixed(d < 10 ? 1 : 0)} d`;
}

export const fmtHours = (min: number) => {
  const h = min / 60;
  return `${h >= 100 ? Math.round(h).toLocaleString("en") : h.toFixed(h < 10 ? 1 : 0)} h`;
};

export const fmtNum = (n: number, digits = 1) =>
  Number.isInteger(n) ? n.toLocaleString("en") : n.toFixed(digits);

/** "2 Mar" from a local date. */
export function fmtDay(date: string) {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
}

export function fmtMonth(month: string) {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-GB", {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

export const fmtRange = (from: string, to: string) =>
  `${fmtDay(from)} – ${fmtDay(to)}${from.slice(0, 4) !== to.slice(0, 4) ? ` ${to.slice(0, 4)}` : ""}`;

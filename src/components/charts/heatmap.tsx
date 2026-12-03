/**
 * People × weeks heatmap (§9 workload): logged hours as a share of scheduled hours, on the
 * one-hue sequential ramp (lighter = less). Server rendered; each cell is focusable with a
 * tooltip. A legend explains the steps; the table view lists the numbers.
 */
export interface HeatRow {
  id: string;
  name: string;
  cells: { label: string; ratio: number | null; detail: string }[];
}

export const HEAT_STEPS = [
  { max: 0.25, cls: "bg-heat-1", label: "Under 25%" },
  { max: 0.5, cls: "bg-heat-2", label: "25–50%" },
  { max: 0.8, cls: "bg-heat-3", label: "50–80%" },
  { max: 1.0, cls: "bg-heat-4", label: "80–100%" },
  { max: Infinity, cls: "bg-heat-5", label: "Over 100%" },
] as const;

const stepFor = (r: number) => HEAT_STEPS.find((s) => r <= s.max)!;

export function Heatmap({
  rows,
  columns,
  title,
}: {
  rows: HeatRow[];
  columns: string[];
  title: string;
}) {
  return (
    <div>
      <div className="overflow-x-auto">
        <table className="w-full border-separate border-spacing-0.5 text-xs" aria-label={title}>
          <thead>
            <tr>
              <th scope="col" className="sr-only">
                Person
              </th>
              {columns.map((c) => (
                <th
                  key={c}
                  scope="col"
                  className="text-fg-subtle px-0.5 pb-1 text-center font-normal whitespace-nowrap"
                >
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <th
                  scope="row"
                  className="text-fg-muted max-w-36 truncate pr-2 text-left font-normal"
                >
                  {r.name}
                </th>
                {r.cells.map((c) => (
                  <td key={c.label} className="p-0">
                    <span
                      role="img"
                      tabIndex={0}
                      title={c.detail}
                      aria-label={`${r.name}, ${c.label}: ${c.detail}`}
                      className={`hover:ring-fg focus-visible:ring-fg block h-6 min-w-6 rounded-sm outline-none hover:ring-2 focus-visible:ring-2 ${
                        c.ratio === null ? "bg-bg-muted" : stepFor(c.ratio).cls
                      }`}
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul
        className="text-fg-muted mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs"
        aria-label="Legend"
      >
        <li className="flex items-center gap-1.5">
          <span className="bg-bg-muted border-border size-3 rounded-sm border" aria-hidden />
          No working hours
        </li>
        {HEAT_STEPS.map((s) => (
          <li key={s.label} className="flex items-center gap-1.5">
            <span className={`${s.cls} size-3 rounded-sm`} aria-hidden />
            {s.label}
          </li>
        ))}
      </ul>
    </div>
  );
}

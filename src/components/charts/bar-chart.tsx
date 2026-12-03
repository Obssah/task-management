"use client";

import { useEffect, useId, useRef, useState } from "react";
import { cn } from "@/lib/utils";

export interface BarDatum {
  label: string;
  value: number;
}

/**
 * Single-series vertical bar chart. One hue (accent), 4px rounded data end anchored to the
 * baseline, 2px gap between bars, recessive grid, hover + keyboard tooltip, table view.
 */
export function BarChart({
  data,
  title,
  unit,
  height = 200,
  showTable = false,
}: {
  data: BarDatum[];
  title: string;
  unit: string;
  height?: number;
  showTable?: boolean;
}) {
  const id = useId();
  const [active, setActive] = useState<number | null>(null);
  // Draw at the container's real width so text stays at its true size on phones.
  const boxRef = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(640);
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(
      ([entry]) => entry && setW(Math.max(280, Math.round(entry.contentRect.width))),
    );
    ro.observe(el);
    return () => ro.disconnect();
  }, [showTable]);
  const max = niceMax(Math.max(...data.map((d) => d.value)));
  const ticks = [0, max / 2, max];
  const H = height;
  const padL = 32;
  const padB = 24;
  const plotW = W - padL;
  const plotH = H - padB - 8;
  const slot = plotW / data.length;
  const barW = Math.min(40, slot - 2 - slot * 0.35);
  const y = (v: number) => 8 + plotH - (v / max) * plotH;
  const longest = Math.max(1, ...data.map((d) => d.label.length));
  const labelEvery = Math.max(1, Math.ceil((longest * 6.5 + 8) / slot));

  if (showTable) {
    return (
      <table className="w-full text-sm">
        <caption className="sr-only">{title}</caption>
        <thead>
          <tr className="border-border text-fg-subtle border-b text-xs">
            <th scope="col" className="py-2 text-left font-medium">
              Period
            </th>
            <th scope="col" className="py-2 text-right font-medium">
              {unit}
            </th>
          </tr>
        </thead>
        <tbody>
          {data.map((d) => (
            <tr key={d.label} className="border-border border-b">
              <th scope="row" className="text-fg-muted py-1.5 text-left font-normal">
                {d.label}
              </th>
              <td className="tabular py-1.5 text-right">{d.value}</td>
            </tr>
          ))}
        </tbody>
      </table>
    );
  }

  const a = active != null ? data[active] : undefined;
  return (
    <div ref={boxRef} className="relative">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full overflow-visible"
        height={H}
        role="group"
        aria-labelledby={`${id}-t`}
        onMouseLeave={() => setActive(null)}
      >
        <title
          id={`${id}-t`}
        >{`${title}: ${data.map((d) => `${d.label} ${d.value}`).join(", ")}`}</title>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={padL} x2={W} y1={y(t)} y2={y(t)} stroke="var(--border)" strokeWidth={1} />
            <text
              x={padL - 8}
              y={y(t)}
              textAnchor="end"
              dominantBaseline="middle"
              className="fill-fg-subtle tabular text-[11px]"
            >
              {t}
            </text>
          </g>
        ))}
        {data.map((d, i) => {
          const cx = padL + slot * i + slot / 2;
          const top = y(d.value);
          const h = 8 + plotH - top;
          const r = Math.min(4, h);
          const x0 = cx - barW / 2;
          const x1 = cx + barW / 2;
          const base = 8 + plotH;
          return (
            <g
              key={d.label}
              tabIndex={0}
              role="button"
              aria-label={`${d.label}: ${d.value} ${unit}`}
              onMouseEnter={() => setActive(i)}
              onFocus={() => setActive(i)}
              onBlur={() => setActive(null)}
              className="outline-none"
            >
              {/* Hit target larger than the mark: the whole column. */}
              <rect x={padL + slot * i} y={8} width={slot} height={plotH} fill="transparent" />
              <path
                d={`M${x0},${base} V${top + r} Q${x0},${top} ${x0 + r},${top} H${x1 - r} Q${x1},${top} ${x1},${top + r} V${base} Z`}
                className={cn(
                  "fill-series-1 transition-opacity",
                  active != null && active !== i && "opacity-40",
                )}
              />
              {/* On narrow charts only every few labels fit; the tooltip and table give all. */}
              {(i % labelEvery === 0 || i === data.length - 1) && (
                <text x={cx} y={H - 6} textAnchor="middle" className="fill-fg-subtle text-[11px]">
                  {d.label}
                </text>
              )}
            </g>
          );
        })}
        {/* Direct label on the latest bar only (selective labelling). */}
        {data.length > 0 && active == null && (
          <text
            x={padL + slot * (data.length - 1) + slot / 2}
            y={y(data[data.length - 1]!.value) - 6}
            textAnchor="middle"
            className="fill-fg tabular text-[11px] font-medium"
          >
            {data[data.length - 1]!.value}
          </text>
        )}
      </svg>
      {a && active != null && (
        <div
          role="status"
          className="border-border bg-bg-elevated shadow-float pointer-events-none absolute -translate-x-1/2 rounded-md border px-2 py-1 text-xs"
          style={{ left: `${((padL + slot * active + slot / 2) / W) * 100}%`, top: 0 }}
        >
          <span className="text-fg-muted">{a.label}</span>{" "}
          <span className="tabular font-medium">{a.value}</span>{" "}
          <span className="text-fg-muted">{unit}</span>
        </div>
      )}
    </div>
  );
}

function niceMax(v: number) {
  if (v <= 0) return 1;
  const pow = 10 ** Math.floor(Math.log10(v));
  const n = v / pow;
  const step = n <= 1 ? 1 : n <= 2 ? 2 : n <= 3 ? 3 : n <= 5 ? 5 : 10;
  return step * pow;
}

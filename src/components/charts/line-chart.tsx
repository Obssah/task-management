"use client";

import { useEffect, useId, useRef, useState } from "react";

export interface LineSeries {
  name: string;
  /** A CSS colour (a token), e.g. var(--series-1). */
  color: string;
  values: (number | null)[];
  dashed?: boolean;
}

/**
 * Line chart for one to three series (§9 burnup, scorecard trend). 2px lines, recessive grid,
 * one y axis, a legend whenever there are two or more series plus a direct label at each
 * line's end, and a crosshair tooltip on hover or keyboard (arrow keys). Table view lives
 * beside it in the panel.
 */
export function LineChart({
  labels,
  series,
  title,
  unit,
  height = 220,
  yMax,
  format = (v: number) => String(v),
}: {
  labels: string[];
  series: LineSeries[];
  title: string;
  unit: string;
  height?: number;
  yMax?: number;
  format?: (v: number) => string;
}) {
  const id = useId();
  const [active, setActive] = useState<number | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(640);
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(
      ([e]) => e && setW(Math.max(280, Math.round(e.contentRect.width))),
    );
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const all = series.flatMap((s) => s.values.filter((v): v is number => v !== null));
  const max = yMax ?? niceMax(Math.max(1, ...all));
  const H = height;
  const padL = 36;
  const padR = series.length > 1 ? 72 : 16;
  const padT = 8;
  const padB = 24;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const n = labels.length;
  const x = (i: number) => padL + (n <= 1 ? plotW / 2 : (i / (n - 1)) * plotW);
  const y = (v: number) => padT + plotH - (v / max) * plotH;
  const ticks = [0, max / 2, max];
  const every = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(plotW / 64))));

  const path = (vals: (number | null)[]) => {
    let d = "";
    let pen = false;
    vals.forEach((v, i) => {
      if (v === null) {
        pen = false;
        return;
      }
      d += `${pen ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
      pen = true;
    });
    return d;
  };

  const pick = (clientX: number) => {
    const svg = boxRef.current?.querySelector("svg");
    if (!svg || n === 0) return;
    const r = svg.getBoundingClientRect();
    const px = ((clientX - r.left) / r.width) * W;
    const i = Math.round(((px - padL) / Math.max(1, plotW)) * (n - 1));
    setActive(Math.max(0, Math.min(n - 1, i)));
  };

  return (
    <div ref={boxRef} className="relative">
      {series.length > 1 && (
        <ul className="text-fg-muted mb-2 flex flex-wrap gap-x-4 gap-y-1 text-xs" aria-hidden>
          {series.map((s) => (
            <li key={s.name} className="flex items-center gap-1.5">
              <svg width="16" height="8" aria-hidden>
                <line
                  x1="0"
                  x2="16"
                  y1="4"
                  y2="4"
                  stroke={s.color}
                  strokeWidth="2"
                  strokeDasharray={s.dashed ? "4 3" : undefined}
                />
              </svg>
              {s.name}
            </li>
          ))}
        </ul>
      )}
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full touch-pan-y overflow-visible outline-none"
        height={H}
        role="img"
        tabIndex={0}
        aria-labelledby={`${id}-t`}
        onMouseMove={(e) => pick(e.clientX)}
        onMouseLeave={() => setActive(null)}
        onFocus={() => setActive((a) => a ?? n - 1)}
        onBlur={() => setActive(null)}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft") setActive((a) => Math.max(0, (a ?? n) - 1));
          else if (e.key === "ArrowRight") setActive((a) => Math.min(n - 1, (a ?? -1) + 1));
          else return;
          e.preventDefault();
        }}
      >
        <title id={`${id}-t`}>
          {`${title}. ${series.map((s) => `${s.name}: ${s.values.at(-1) ?? "no data"} at ${labels.at(-1)}`).join("; ")}. Use the arrow keys to read each point, or switch to the table.`}
        </title>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={padL} x2={W - padR} y1={y(t)} y2={y(t)} stroke="var(--border)" />
            <text
              x={padL - 8}
              y={y(t)}
              textAnchor="end"
              dominantBaseline="middle"
              className="fill-fg-subtle tabular text-[11px]"
            >
              {format(t)}
            </text>
          </g>
        ))}
        {labels.map((l, i) =>
          i % every === 0 || i === n - 1 ? (
            <text
              key={l}
              x={x(i)}
              y={H - 6}
              textAnchor={i === 0 ? "start" : i === n - 1 ? "end" : "middle"}
              className="fill-fg-subtle text-[11px]"
            >
              {l}
            </text>
          ) : null,
        )}
        {active !== null && (
          <line
            x1={x(active)}
            x2={x(active)}
            y1={padT}
            y2={padT + plotH}
            stroke="var(--border-strong)"
          />
        )}
        {series.map((s) => (
          <g key={s.name}>
            <path
              d={path(s.values)}
              fill="none"
              stroke={s.color}
              strokeWidth={2}
              strokeLinejoin="round"
              strokeLinecap="round"
              strokeDasharray={s.dashed ? "5 4" : undefined}
            />
            {/* A lone point between gaps still shows. */}
            {s.values.map((v, i) =>
              v !== null && s.values[i - 1] == null && s.values[i + 1] == null ? (
                <circle key={i} cx={x(i)} cy={y(v)} r={4} fill={s.color} />
              ) : null,
            )}
            {active !== null && s.values[active] != null && (
              <circle
                cx={x(active)}
                cy={y(s.values[active]!)}
                r={4.5}
                fill={s.color}
                stroke="var(--bg)"
                strokeWidth={2}
              />
            )}
          </g>
        ))}
        {/* Direct labels at the end of each line (with the legend, identity is never colour alone). */}
        {series.length > 1 &&
          endLabels(series, y).map((l) => (
            <text
              key={l.name}
              x={W - padR + 8}
              y={l.y}
              dominantBaseline="middle"
              className="fill-fg-muted text-[11px]"
            >
              {l.name}
            </text>
          ))}
      </svg>
      {active !== null && (
        <div
          role="status"
          className="border-border bg-bg-elevated shadow-float pointer-events-none absolute top-6 z-10 min-w-28 rounded-md border px-2 py-1.5 text-xs"
          style={{
            left: `${(x(active) / W) * 100}%`,
            transform: `translateX(${x(active) > W / 2 ? "calc(-100% - 8px)" : "8px"})`,
          }}
        >
          <p className="text-fg-muted mb-1">{labels[active]}</p>
          {series.map((s) => (
            <p key={s.name} className="flex items-center justify-between gap-3">
              <span className="flex items-center gap-1.5">
                <span className="size-2 rounded-full" style={{ background: s.color }} aria-hidden />
                {s.name}
              </span>
              <span className="tabular font-medium">
                {s.values[active] == null
                  ? "–"
                  : `${format(s.values[active]!)}${unit ? ` ${unit}` : ""}`}
              </span>
            </p>
          ))}
        </div>
      )}
    </div>
  );
}

/** End-of-line label positions, nudged apart so they never overlap. */
function endLabels(series: LineSeries[], y: (v: number) => number) {
  const out = series
    .map((s) => {
      const last = [...s.values].reverse().find((v) => v !== null);
      return last == null ? null : { name: s.name, y: y(last) };
    })
    .filter((l): l is { name: string; y: number } => !!l)
    .sort((a, b) => a.y - b.y);
  for (let i = 1; i < out.length; i++)
    if (out[i]!.y - out[i - 1]!.y < 13) out[i]!.y = out[i - 1]!.y + 13;
  return out;
}

export function niceMax(v: number) {
  if (v <= 0) return 1;
  const pow = 10 ** Math.floor(Math.log10(v));
  const r = v / pow;
  const step = r <= 1 ? 1 : r <= 2 ? 2 : r <= 3 ? 3 : r <= 5 ? 5 : 10;
  return step * pow;
}

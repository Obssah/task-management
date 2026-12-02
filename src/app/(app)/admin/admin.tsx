"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Avatar } from "@/components/ui/misc";
import { resolveTracking, type OnOffInherit } from "@/lib/domain/tracking";
import { users, workspaces } from "@/lib/sample/data";
import { trackingSettings } from "@/lib/sample/more";
import { cn } from "@/lib/utils";

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="border-border inline-flex rounded-md border p-0.5 text-xs"
    >
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn(
            "text-fg-muted h-6 rounded px-2",
            value === o.value && "bg-bg-hover text-fg font-medium",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

const OII = [
  { value: "INHERIT", label: "Inherit" },
  { value: "ON", label: "On" },
  { value: "OFF", label: "Off" },
] as const;

export function TrackingSection() {
  const [global, setGlobal] = useState<"ON" | "OFF">(trackingSettings.global);
  const [ws, setWs] = useState<Record<string, OnOffInherit>>(trackingSettings.workspaces);
  const [us, setUs] = useState<Record<string, OnOffInherit>>(trackingSettings.users);
  const [scope, setScope] = useState("w-product");
  const saved = (what: string) => toast(`${what} saved. Change recorded in the audit log.`);

  return (
    <div className="max-w-4xl space-y-8 px-4 py-6 sm:px-6">
      <section aria-labelledby="g-h" className="space-y-2">
        <h2 id="g-h" className="text-base font-semibold">
          Default for the organisation
        </h2>
        <p className="text-fg-muted text-sm">
          Used when nothing more specific is set. It’s a default, not a switch for everyone:
          workspace, person and task settings override it.
        </p>
        <Segmented
          label="Organisation default"
          value={global}
          options={[
            { value: "ON", label: "Tracking on" },
            { value: "OFF", label: "Tracking off" },
          ]}
          onChange={(v) => {
            setGlobal(v);
            saved("Organisation default");
          }}
        />
      </section>

      <section aria-labelledby="w-h" className="space-y-3">
        <h2 id="w-h" className="text-base font-semibold">
          Workspaces
        </h2>
        <ul className="divide-border border-border divide-y rounded-md border">
          {workspaces.map((w) => (
            <li key={w.id} className="flex items-center justify-between gap-3 px-3 py-2">
              <span className="text-sm">{w.name}</span>
              <Segmented
                label={`Tracking in ${w.name}`}
                value={ws[w.id] ?? "INHERIT"}
                options={OII}
                onChange={(v) => {
                  setWs((s) => ({ ...s, [w.id]: v }));
                  saved(`${w.name} setting`);
                }}
              />
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="who-h" className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 id="who-h" className="text-base font-semibold">
              Who is tracked
            </h2>
            <p className="text-fg-muted text-sm">
              The result for each person, and which setting decided it.
            </p>
          </div>
          <label className="text-fg-muted flex items-center gap-2 text-sm">
            In workspace
            <select
              value={scope}
              onChange={(e) => setScope(e.target.value)}
              className="border-border-strong bg-bg-elevated text-fg h-8 rounded-md border px-2 text-sm"
            >
              {workspaces.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div
          tabIndex={0}
          role="region"
          aria-label="Who is tracked"
          className="border-border overflow-x-auto rounded-md border"
        >
          <table className="w-full min-w-[560px] text-sm">
            <thead>
              <tr className="border-border text-fg-subtle h-9 border-b text-xs">
                <th scope="col" className="px-3 text-left font-medium">
                  Person
                </th>
                <th scope="col" className="px-3 text-left font-medium">
                  Personal setting
                </th>
                <th scope="col" className="px-3 text-left font-medium">
                  Result
                </th>
                <th scope="col" className="px-3 text-left font-medium">
                  Decided by
                </th>
              </tr>
            </thead>
            <tbody>
              {users.map((u) => {
                const r = resolveTracking({
                  global,
                  workspace: ws[scope] ?? "INHERIT",
                  user: us[u.id] ?? "INHERIT",
                  task: "INHERIT",
                });
                return (
                  <tr key={u.id} className="border-border h-11 border-b last:border-0">
                    <th scope="row" className="px-3 text-left font-normal">
                      <span className="flex items-center gap-2">
                        <Avatar userId={u.id} size="sm" /> {u.name}
                      </span>
                    </th>
                    <td className="px-3">
                      <Segmented
                        label={`Tracking for ${u.name}`}
                        value={us[u.id] ?? "INHERIT"}
                        options={OII}
                        onChange={(v) => {
                          setUs((s) => ({ ...s, [u.id]: v }));
                          saved(`${u.name}’s setting`);
                        }}
                      />
                    </td>
                    <td className="px-3">
                      <span
                        className={cn(
                          "inline-flex items-center gap-1.5",
                          r.on ? "text-fg" : "text-fg-muted",
                        )}
                      >
                        <span
                          className={cn(
                            "size-2 rounded-full",
                            r.on ? "bg-success" : "bg-border-strong",
                          )}
                          aria-hidden
                        />
                        {r.on ? "Tracked" : "Not tracked"}
                      </span>
                    </td>
                    <td className="text-fg-muted px-3">
                      {r.decidedBy === "user"
                        ? "Personal setting"
                        : r.decidedBy === "workspace"
                          ? `${workspaces.find((w) => w.id === scope)?.name} workspace`
                          : "Organisation default"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="text-fg-subtle text-xs">
          Workspace managers can also require or exempt a single task; that overrides everything
          above.
        </p>
      </section>
    </div>
  );
}

"use client";

import { Plus, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "@/lib/toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { OnOffInherit } from "@/lib/domain/tracking";
import { cn } from "@/lib/utils";
import type { TrackingSettingsView, WhoIsTrackedRow } from "@/server/time/tracking";
import { saveTimeRulesAction, setTrackingAction, whoIsTrackedAction } from "./actions";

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

/** §5.1 precedence, §5.4 forgotten-timer limits, §5.6 timesheet flow, §11 holidays. */
export function TrackingSection({
  settings,
  initialWho,
}: {
  settings: TrackingSettingsView;
  initialWho: WhoIsTrackedRow[];
}) {
  const router = useRouter();
  const [, startRefresh] = useTransition();
  const [global, setGlobal] = useState(settings.global);
  const [ws, setWs] = useState<Record<string, OnOffInherit>>(
    Object.fromEntries(settings.workspaces.map((w) => [w.id, w.tracking])),
  );
  const [scope, setScope] = useState(settings.workspaces[0]?.id ?? "");
  const [who, setWho] = useState(initialWho);
  const [rules, setRules] = useState({
    idleMinutes: String(settings.idleMinutes),
    longRunMinutes: String(settings.longRunMinutes),
    maxRunHours: String(settings.maxRunMinutes / 60),
  });
  const [approval, setApproval] = useState(settings.timesheetApproval);
  const [holidays, setHolidays] = useState(settings.holidays);
  const [newHoliday, setNewHoliday] = useState({ date: "", name: "" });

  const reloadWho = async (id = scope) => {
    if (!id) return;
    const rows = await whoIsTrackedAction(id).catch(() => null);
    if (rows) setWho(rows);
  };

  /** Save one precedence setting; on refusal put the old value back. */
  const save = async (
    input: Parameters<typeof setTrackingAction>[0],
    what: string,
    undo: () => void,
  ) => {
    const r = await setTrackingAction(input).catch(() => null);
    if (!r?.ok) {
      undo();
      return void toast.error(r?.error ?? "You’re offline. Try again.");
    }
    toast(`${what} saved. The change is in the audit log.`);
    await reloadWho();
    startRefresh(() => router.refresh());
  };

  const saveRules = async (patch: Parameters<typeof saveTimeRulesAction>[0], what: string) => {
    const r = await saveTimeRulesAction(patch).catch(() => null);
    if (!r?.ok) return void toast.error(r?.error ?? "You’re offline. Try again.");
    toast(`${what} saved.`);
    return true;
  };

  const scopeName = settings.workspaces.find((w) => w.id === scope)?.name ?? "this";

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
            const before = global;
            setGlobal(v);
            void save({ scope: "global", value: v }, "Organisation default", () =>
              setGlobal(before),
            );
          }}
        />
      </section>

      <section aria-labelledby="w-h" className="space-y-3">
        <h2 id="w-h" className="text-base font-semibold">
          Workspaces
        </h2>
        <ul className="divide-border border-border divide-y rounded-md border">
          {settings.workspaces.map((w) => (
            <li key={w.id} className="flex items-center justify-between gap-3 px-3 py-2">
              <span className="text-sm">{w.name}</span>
              <Segmented
                label={`Tracking in ${w.name}`}
                value={ws[w.id] ?? "INHERIT"}
                options={OII}
                onChange={(v) => {
                  const before = ws[w.id] ?? "INHERIT";
                  setWs((s) => ({ ...s, [w.id]: v }));
                  void save({ scope: "workspace", id: w.id, value: v }, `${w.name} setting`, () =>
                    setWs((s) => ({ ...s, [w.id]: before })),
                  );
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
              onChange={(e) => {
                setScope(e.target.value);
                void reloadWho(e.target.value);
              }}
              className="border-border-strong bg-bg-elevated text-fg h-8 rounded-md border px-2 text-sm"
            >
              {settings.workspaces.map((w) => (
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
              {who.map((u) => (
                <tr key={u.id} className="border-border h-11 border-b last:border-0">
                  <th scope="row" className="px-3 text-left font-normal">
                    {u.name}
                  </th>
                  <td className="px-3">
                    <Segmented
                      label={`Tracking for ${u.name}`}
                      value={u.personal}
                      options={OII}
                      onChange={(v) => {
                        const before = u.personal;
                        setWho((rows) =>
                          rows.map((x) => (x.id === u.id ? { ...x, personal: v } : x)),
                        );
                        void save(
                          { scope: "user", id: u.id, value: v },
                          `${u.name}’s setting`,
                          () =>
                            setWho((rows) =>
                              rows.map((x) => (x.id === u.id ? { ...x, personal: before } : x)),
                            ),
                        );
                      }}
                    />
                  </td>
                  <td className="px-3">
                    <span
                      className={cn(
                        "inline-flex items-center gap-1.5",
                        u.on ? "text-fg" : "text-fg-muted",
                      )}
                    >
                      <span
                        className={cn(
                          "size-2 rounded-full",
                          u.on ? "bg-success" : "bg-border-strong",
                        )}
                        aria-hidden
                      />
                      {u.on ? "Tracked" : "Not tracked"}
                    </span>
                  </td>
                  <td className="text-fg-muted px-3">
                    {u.decidedBy === "user"
                      ? "Personal setting"
                      : u.decidedBy === "workspace"
                        ? `${scopeName} workspace`
                        : "Organisation default"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-fg-subtle text-xs">
          Workspace managers can also require or exempt a single task; that overrides everything
          above.
        </p>
      </section>

      <section aria-labelledby="f-h" className="space-y-3">
        <div>
          <h2 id="f-h" className="text-base font-semibold">
            Forgotten timers
          </h2>
          <p className="text-fg-muted text-sm">
            Timers pause on their own when nobody is there. People then choose to keep or discard
            the time since their last activity.
          </p>
        </div>
        <form
          className="grid gap-3 sm:grid-cols-3"
          onSubmit={(e) => {
            e.preventDefault();
            void saveRules(
              {
                idleMinutes: Number(rules.idleMinutes),
                longRunMinutes: Number(rules.longRunMinutes),
                maxRunMinutes: Math.round(Number(rules.maxRunHours) * 60),
              },
              "Timer limits",
            );
          }}
        >
          <label className="text-sm">
            <span className="mb-1 block font-medium">Idle after (minutes)</span>
            <Input
              inputMode="numeric"
              value={rules.idleMinutes}
              onChange={(e) => setRules((r) => ({ ...r, idleMinutes: e.target.value }))}
            />
            <span className="text-fg-subtle mt-1 block text-xs">No open app for this long.</span>
          </label>
          <label className="text-sm">
            <span className="mb-1 block font-medium">Ask “Still working?” after (minutes)</span>
            <Input
              inputMode="numeric"
              value={rules.longRunMinutes}
              onChange={(e) => setRules((r) => ({ ...r, longRunMinutes: e.target.value }))}
            />
            <span className="text-fg-subtle mt-1 block text-xs">
              Unanswered for 10 minutes, the timer pauses.
            </span>
          </label>
          <label className="text-sm">
            <span className="mb-1 block font-medium">Longest run (hours)</span>
            <Input
              inputMode="decimal"
              value={rules.maxRunHours}
              onChange={(e) => setRules((r) => ({ ...r, maxRunHours: e.target.value }))}
            />
            <span className="text-fg-subtle mt-1 block text-xs">Pauses even if active.</span>
          </label>
          <div className="sm:col-span-3">
            <Button type="submit" size="sm" variant="primary">
              Save limits
            </Button>
          </div>
        </form>
      </section>

      <section aria-labelledby="t-h" className="space-y-2">
        <h2 id="t-h" className="text-base font-semibold">
          Timesheet approval
        </h2>
        <p className="text-fg-muted text-sm">
          People submit each week; their reporting manager (or an Admin, if they have none) approves
          it. A submitted week is locked.
        </p>
        <Segmented
          label="Timesheet approval"
          value={approval ? "ON" : "OFF"}
          options={[
            { value: "OFF", label: "Off" },
            { value: "ON", label: "Weekly approval" },
          ]}
          onChange={async (v) => {
            const before = approval;
            setApproval(v === "ON");
            if (!(await saveRules({ timesheetApproval: v === "ON" }, "Timesheet approval")))
              setApproval(before);
          }}
        />
      </section>

      <section aria-labelledby="h-h" className="space-y-3">
        <div>
          <h2 id="h-h" className="text-base font-semibold">
            Holidays
          </h2>
          <p className="text-fg-muted text-sm">
            Not working time: projected finishes, follow-ups and scheduled hours skip them.
          </p>
        </div>
        {holidays.length > 0 && (
          <ul className="divide-border border-border divide-y rounded-md border">
            {holidays.map((h) => (
              <li key={h.date} className="flex items-center gap-3 px-3 py-1.5 text-sm">
                <span className="tabular text-fg-muted w-28">{h.date}</span>
                <span className="flex-1">{h.name}</span>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={`Remove ${h.name}`}
                  onClick={async () => {
                    const next = holidays.filter((x) => x.date !== h.date);
                    if (await saveRules({ holidays: next }, "Holidays")) setHolidays(next);
                  }}
                >
                  <X className="!size-3.5" />
                </Button>
              </li>
            ))}
          </ul>
        )}
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!newHoliday.date || !newHoliday.name.trim()) return;
            const next = [...holidays.filter((x) => x.date !== newHoliday.date), newHoliday].sort(
              (a, b) => a.date.localeCompare(b.date),
            );
            if (await saveRules({ holidays: next }, "Holidays")) {
              setHolidays(next);
              setNewHoliday({ date: "", name: "" });
            }
          }}
        >
          <label className="text-sm">
            <span className="mb-1 block text-xs font-medium">Date</span>
            <Input
              type="date"
              value={newHoliday.date}
              onChange={(e) => setNewHoliday((h) => ({ ...h, date: e.target.value }))}
            />
          </label>
          <label className="text-sm">
            <span className="mb-1 block text-xs font-medium">Name</span>
            <Input
              value={newHoliday.name}
              onChange={(e) => setNewHoliday((h) => ({ ...h, name: e.target.value }))}
              placeholder="e.g. Genna"
            />
          </label>
          <Button type="submit" size="sm">
            <Plus /> Add holiday
          </Button>
        </form>
      </section>
    </div>
  );
}

"use client";

/**
 * Activity and privacy settings (SPEC.md §6.1, §6.3, §11): one switch per tracking category,
 * staleness thresholds, retention, and approved leave.
 */
import { Plus, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "@/lib/toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { OrgActivitySettings } from "@/server/activity";
import type { LeaveRow } from "@/server/privacy";
import { addLeaveAction, removeLeaveAction, saveActivitySettingsAction } from "./actions";
import { Segmented } from "./admin";

const SWITCHES: {
  key: "viewTracking" | "readReceipts" | "loginActivity";
  label: string;
  help: string;
}[] = [
  {
    key: "viewTracking",
    label: "View tracking",
    help: "When each person last opened a task. Feeds “not opened” staleness.",
  },
  {
    key: "readReceipts",
    label: "Read receipts",
    help: "“Seen by” on tasks and their latest comment.",
  },
  {
    key: "loginActivity",
    label: "Login activity",
    help: "Each person’s last sign-in and last active time.",
  },
];

const fmtDay = (d: string) =>
  new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" }).format(
    new Date(`${d}T12:00:00Z`),
  );

export function ActivitySection({
  settings,
  leave,
  people,
}: {
  settings: OrgActivitySettings;
  leave: LeaveRow[];
  people: { id: string; name: string }[];
}) {
  const router = useRouter();
  const [s, setS] = useState(settings);
  const [stale, setStale] = useState({
    notOpened: settings.staleNotOpenedDays?.toString() ?? "",
    noUpdate: settings.staleNoUpdateDays?.toString() ?? "",
    noTime: settings.staleNoTimeDays?.toString() ?? "",
  });
  const [keep, setKeep] = useState({
    audit: String(settings.auditRetentionDays),
    activity: String(settings.activityRetentionDays),
  });
  const [form, setForm] = useState({ userId: "", start: "", end: "", note: "" });

  async function save(patch: Record<string, unknown>, what: string) {
    const r = await saveActivitySettingsAction(patch);
    if (!r.ok) {
      toast.error(r.error);
      return false;
    }
    toast(`${what} saved.`);
    router.refresh();
    return true;
  }

  return (
    <div className="max-w-3xl space-y-8 p-4 md:p-6">
      <section aria-labelledby="sig-h" className="space-y-3">
        <div>
          <h2 id="sig-h" className="text-base font-semibold">
            Activity signals
          </h2>
          <p className="text-fg-muted text-sm">
            Shown only to Admins, the workspace’s managers and people’s reporting managers, and
            never for workspaces they can’t see. Everyone can see what is recorded about them on
            their{" "}
            <a className="underline" href="/settings/my-data">
              My data
            </a>{" "}
            page. Switching a category off stops recording it and hides it everywhere.
          </p>
        </div>
        <ul className="divide-border border-border divide-y rounded-md border">
          {SWITCHES.map((c) => (
            <li key={c.key} className="flex flex-wrap items-center gap-3 px-3 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">{c.label}</p>
                <p className="text-fg-subtle text-xs">{c.help}</p>
              </div>
              <Segmented
                label={c.label}
                value={s[c.key] ? "ON" : "OFF"}
                options={[
                  { value: "ON", label: "On" },
                  { value: "OFF", label: "Off" },
                ]}
                onChange={async (v) => {
                  const before = s[c.key];
                  setS((x) => ({ ...x, [c.key]: v === "ON" }));
                  if (!(await save({ [c.key]: v === "ON" }, c.label)))
                    setS((x) => ({ ...x, [c.key]: before }));
                }}
              />
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="st-h" className="space-y-3">
        <div>
          <h2 id="st-h" className="text-base font-semibold">
            Staleness
          </h2>
          <p className="text-fg-muted text-sm">
            Open tasks are flagged in Needs attention after this many working days. Weekends,
            holidays and approved leave don’t count. Leave a box empty to switch that flag off.
          </p>
        </div>
        <form
          className="grid gap-3 sm:grid-cols-3"
          onSubmit={(e) => {
            e.preventDefault();
            void save(
              {
                staleNotOpenedDays: stale.notOpened,
                staleNoUpdateDays: stale.noUpdate,
                staleNoTimeDays: stale.noTime,
              },
              "Staleness",
            );
          }}
        >
          <NumberField
            label="Not opened by the assignee"
            value={stale.notOpened}
            onChange={(v) => setStale((x) => ({ ...x, notOpened: v }))}
          />
          <NumberField
            label="No update"
            value={stale.noUpdate}
            onChange={(v) => setStale((x) => ({ ...x, noUpdate: v }))}
          />
          <NumberField
            label="No time logged"
            value={stale.noTime}
            onChange={(v) => setStale((x) => ({ ...x, noTime: v }))}
            help="Only where time tracking is on."
          />
          <div className="sm:col-span-3">
            <Button type="submit" size="sm" variant="primary">
              Save staleness
            </Button>
          </div>
        </form>
      </section>

      <section aria-labelledby="ret-h" className="space-y-3">
        <div>
          <h2 id="ret-h" className="text-base font-semibold">
            Retention
          </h2>
          <p className="text-fg-muted text-sm">
            A nightly job removes older entries and records each removal in the audit log.
          </p>
        </div>
        <form
          className="grid gap-3 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            void save(
              {
                auditRetentionDays: Number(keep.audit),
                activityRetentionDays: Number(keep.activity),
              },
              "Retention",
            );
          }}
        >
          <NumberField
            label="Keep the audit log (days)"
            value={keep.audit}
            onChange={(v) => setKeep((x) => ({ ...x, audit: v }))}
            help="365 to 3,650 days."
          />
          <NumberField
            label="Keep activity signals (days)"
            value={keep.activity}
            onChange={(v) => setKeep((x) => ({ ...x, activity: v }))}
            help="30 to 1,825 days."
          />
          <div className="sm:col-span-2">
            <Button type="submit" size="sm" variant="primary">
              Save retention
            </Button>
          </div>
        </form>
      </section>

      <section aria-labelledby="lv-h" className="space-y-3">
        <div>
          <h2 id="lv-h" className="text-base font-semibold">
            Leave
          </h2>
          <p className="text-fg-muted text-sm">
            Approved leave. Days on leave don’t count towards staleness.
          </p>
        </div>
        {leave.length > 0 ? (
          <ul className="divide-border border-border divide-y rounded-md border text-sm">
            {leave.map((l) => (
              <li key={l.id} className="flex items-center gap-3 px-3 py-2">
                <span className="min-w-0 flex-1 truncate">
                  {l.name}
                  {l.note ? <span className="text-fg-subtle"> · {l.note}</span> : null}
                </span>
                <span className="text-fg-muted tabular text-xs">
                  {fmtDay(l.start)}
                  {l.end !== l.start ? ` – ${fmtDay(l.end)}` : ""}
                </span>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={`Remove ${l.name}’s leave from ${fmtDay(l.start)}`}
                  onClick={async () => {
                    const r = await removeLeaveAction(l.id);
                    if (!r.ok) return void toast.error(r.error);
                    toast("Leave removed.");
                    router.refresh();
                  }}
                >
                  <X className="!size-3.5" />
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-fg-subtle text-sm">No upcoming leave.</p>
        )}
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            const r = await addLeaveAction(form);
            if (!r.ok) return void toast.error(r.error);
            toast("Leave added.");
            setForm({ userId: "", start: "", end: "", note: "" });
            router.refresh();
          }}
        >
          <label className="text-fg-muted text-xs">
            Person
            <select
              required
              value={form.userId}
              onChange={(e) => setForm((f) => ({ ...f, userId: e.target.value }))}
              className="border-border bg-bg text-fg mt-0.5 block h-8 rounded-md border px-2 text-sm"
            >
              <option value="">Choose…</option>
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label className="text-fg-muted text-xs">
            First day
            <Input
              required
              type="date"
              value={form.start}
              onChange={(e) => setForm((f) => ({ ...f, start: e.target.value }))}
              className="mt-0.5"
            />
          </label>
          <label className="text-fg-muted text-xs">
            Last day
            <Input
              required
              type="date"
              value={form.end}
              onChange={(e) => setForm((f) => ({ ...f, end: e.target.value }))}
              className="mt-0.5"
            />
          </label>
          <label className="text-fg-muted min-w-40 flex-1 text-xs">
            Note (optional)
            <Input
              value={form.note}
              onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))}
              className="mt-0.5"
            />
          </label>
          <Button type="submit" size="sm">
            <Plus /> Add leave
          </Button>
        </form>
      </section>
    </div>
  );
}

function NumberField({
  label,
  value,
  onChange,
  help,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  help?: string;
}) {
  return (
    <label className="text-sm">
      <span className="mb-1 block font-medium">{label}</span>
      <Input inputMode="numeric" value={value} onChange={(e) => onChange(e.target.value)} />
      {help && <span className="text-fg-subtle mt-1 block text-xs">{help}</span>}
    </label>
  );
}

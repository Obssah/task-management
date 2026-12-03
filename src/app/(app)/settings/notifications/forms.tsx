"use client";

/**
 * Personal notification preferences (SPEC.md §8.1, §8.2) and, for Admins, the organization's
 * defaults. Triggers the organization made mandatory are shown but cannot be turned off.
 */
import { useState } from "react";
import { toast } from "@/lib/toast";
import { saveMySettingsAction, saveOrgDefaultsAction } from "@/app/actions/collab";
import { PushControl } from "@/components/app/push";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { MySettings } from "@/server/notifications/settings";

const DAYS = [
  [1, "Mon"],
  [2, "Tue"],
  [3, "Wed"],
  [4, "Thu"],
  [5, "Fri"],
  [6, "Sat"],
  [0, "Sun"],
] as const;

function Section({
  id,
  title,
  hint,
  children,
}: {
  id: string;
  title: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="space-y-3">
      <div>
        <h2 id={id} className="text-base font-semibold">
          {title}
        </h2>
        {hint && <p className="text-fg-muted text-sm">{hint}</p>}
      </div>
      {children}
    </section>
  );
}

const check = "accent-[var(--accent)] size-4";

export function NotificationSettingsForm({
  initial,
  vapidKey,
  timeZone,
}: {
  initial: MySettings;
  vapidKey: string | null;
  timeZone: string;
}) {
  const [s, setS] = useState(initial);
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof MySettings>(k: K, v: MySettings[K]) =>
    setS((x) => ({ ...x, [k]: v }));

  const save = async () => {
    setBusy(true);
    const r = await saveMySettingsAction({
      channels: Object.fromEntries(
        s.triggers.map((t) => [t.kind, { push: t.push, email: t.email }]),
      ),
      quietStart: s.quietStart || null,
      quietEnd: s.quietEnd || null,
      digest: s.digest,
      sound: s.sound,
      workDays: s.workDays,
      workStart: s.workStart,
      workEnd: s.workEnd,
      awayUntil: s.awayUntil || null,
    }).catch(() => null);
    setBusy(false);
    if (!r?.ok) return toast.error((r && !r.ok && r.error) || "Couldn’t save. Try again.");
    toast("Notification settings saved");
  };

  return (
    <form
      className="space-y-10"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <Section
        id="ns-device"
        title="This device"
        hint="Device notifications reach you when no tab of the app is in front of you."
      >
        <PushControl vapidKey={vapidKey} />
        <p className="text-fg-subtle text-xs">
          {s.pushDevices === 0
            ? "No devices are set up yet."
            : `${s.pushDevices} device${s.pushDevices === 1 ? "" : "s"} set up in total.`}{" "}
          Your Inbox always has everything.
        </p>
      </Section>

      <Section
        id="ns-triggers"
        title="What to send"
        hint="Everything goes to your Inbox. Choose where else each one goes."
      >
        <div className="border-border overflow-x-auto rounded-md border">
          <table className="w-full text-sm">
            <thead className="bg-bg-subtle text-fg-muted text-xs">
              <tr>
                <th scope="col" className="px-3 py-2 text-left font-medium">
                  Notification
                </th>
                <th scope="col" className="w-20 px-3 py-2 font-medium">
                  Device
                </th>
                <th scope="col" className="w-20 px-3 py-2 font-medium">
                  Email
                </th>
              </tr>
            </thead>
            <tbody className="divide-border divide-y">
              {s.triggers.map((t, i) => (
                <tr key={t.kind}>
                  <th scope="row" className="px-3 py-2 text-left font-normal">
                    {t.label}
                    {t.mandatory && (
                      <span className="text-fg-subtle block text-xs">
                        Required by your organization
                      </span>
                    )}
                  </th>
                  {(["push", "email"] as const).map((ch) => (
                    <td key={ch} className="px-3 py-2 text-center">
                      <input
                        type="checkbox"
                        className={check}
                        aria-label={`${t.label}: ${ch === "push" ? "device" : "email"}`}
                        checked={t[ch]}
                        disabled={t.mandatory}
                        onChange={(e) =>
                          set(
                            "triggers",
                            s.triggers.map((x, j) =>
                              j === i ? { ...x, [ch]: e.target.checked } : x,
                            ),
                          )
                        }
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            className={check}
            checked={s.sound}
            onChange={(e) => set("sound", e.target.checked)}
          />
          Play a sound for in-app notifications
        </label>
      </Section>

      <Section
        id="ns-hours"
        title="Working hours and quiet hours"
        hint={`Follow-ups wait for your working hours. Device notifications pause in quiet hours, except urgent ones you’ve made mandatory. Times are in ${timeZone}.`}
      >
        <div role="group" aria-label="Working days" className="flex flex-wrap gap-1">
          {DAYS.map(([d, l]) => (
            <button
              key={d}
              type="button"
              aria-pressed={s.workDays.includes(d)}
              onClick={() =>
                set(
                  "workDays",
                  s.workDays.includes(d) ? s.workDays.filter((x) => x !== d) : [...s.workDays, d],
                )
              }
              className="border-border aria-pressed:border-accent aria-pressed:bg-accent/10 h-8 rounded border px-2.5 text-sm"
            >
              {l}
            </button>
          ))}
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1">
            <span className="text-sm font-medium">Working hours start</span>
            <Input
              type="time"
              value={s.workStart}
              onChange={(e) => set("workStart", e.target.value)}
              required
            />
          </label>
          <label className="grid gap-1">
            <span className="text-sm font-medium">Working hours end</span>
            <Input
              type="time"
              value={s.workEnd}
              onChange={(e) => set("workEnd", e.target.value)}
              required
            />
          </label>
          <label className="grid gap-1">
            <span className="text-sm font-medium">Quiet hours from</span>
            <Input
              type="time"
              value={s.quietStart ?? ""}
              onChange={(e) => set("quietStart", e.target.value || null)}
            />
          </label>
          <label className="grid gap-1">
            <span className="text-sm font-medium">Quiet hours until</span>
            <Input
              type="time"
              value={s.quietEnd ?? ""}
              onChange={(e) => set("quietEnd", e.target.value || null)}
            />
          </label>
          <label className="grid gap-1">
            <span className="text-sm font-medium">Away until</span>
            <Input
              type="date"
              value={s.awayUntil ?? ""}
              onChange={(e) => set("awayUntil", e.target.value || null)}
              aria-describedby="ns-away-hint"
            />
            <span id="ns-away-hint" className="text-fg-subtle text-xs">
              On leave? Follow-ups wait until you’re back.
            </span>
          </label>
        </div>
      </Section>

      <Section
        id="ns-digest"
        title="Email digest"
        hint="A summary of unread items at the start of your working day."
      >
        <div className="flex flex-wrap gap-4 text-sm">
          {(
            [
              ["NONE", "Off"],
              ["DAILY", "Daily"],
              ["WEEKLY", "Weekly (Mondays)"],
            ] as const
          ).map(([v, l]) => (
            <label key={v} className="flex items-center gap-1.5">
              <input
                type="radio"
                name="digest"
                checked={s.digest === v}
                onChange={() => set("digest", v)}
              />
              {l}
            </label>
          ))}
        </div>
      </Section>

      <div className="border-border flex justify-end border-t pt-4">
        <Button type="submit" variant="primary" disabled={busy}>
          Save settings
        </Button>
      </div>
    </form>
  );
}

type OrgRow = {
  kind: string;
  label: string;
  push: boolean;
  email: boolean;
  mandatory: boolean;
  canBeMandatory: boolean;
};

export function OrgDefaultsForm({ initial }: { initial: OrgRow[] }) {
  const [rows, setRows] = useState(initial);
  const [busy, setBusy] = useState(false);
  return (
    <Section
      id="ns-org"
      title="Organization defaults"
      hint="Admins only. Defaults apply to everyone who hasn’t chosen otherwise. Mandatory notifications can’t be turned off."
    >
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          const r = await saveOrgDefaultsAction(rows).catch(() => null);
          setBusy(false);
          if (!r?.ok) return toast.error((r && !r.ok && r.error) || "Couldn’t save. Try again.");
          toast("Organization defaults saved");
        }}
        className="space-y-3"
      >
        <div className="border-border overflow-x-auto rounded-md border">
          <table className="w-full text-sm">
            <thead className="bg-bg-subtle text-fg-muted text-xs">
              <tr>
                <th scope="col" className="px-3 py-2 text-left font-medium">
                  Notification
                </th>
                <th scope="col" className="w-20 px-3 py-2 font-medium">
                  Device
                </th>
                <th scope="col" className="w-20 px-3 py-2 font-medium">
                  Email
                </th>
                <th scope="col" className="w-24 px-3 py-2 font-medium">
                  Mandatory
                </th>
              </tr>
            </thead>
            <tbody className="divide-border divide-y">
              {rows.map((t, i) => (
                <tr key={t.kind}>
                  <th scope="row" className="px-3 py-2 text-left font-normal">
                    {t.label}
                  </th>
                  {(["push", "email", "mandatory"] as const).map((ch) => (
                    <td key={ch} className="px-3 py-2 text-center">
                      {ch === "mandatory" && !t.canBeMandatory ? (
                        <span className="text-fg-subtle" aria-label="Not available">
                          —
                        </span>
                      ) : (
                        <input
                          type="checkbox"
                          className={check}
                          aria-label={`${t.label}: ${ch === "push" ? "device" : ch}`}
                          checked={t[ch]}
                          onChange={(e) =>
                            setRows((rs) =>
                              rs.map((x, j) => (j === i ? { ...x, [ch]: e.target.checked } : x)),
                            )
                          }
                        />
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="flex justify-end">
          <Button type="submit" variant="primary" disabled={busy}>
            Save defaults
          </Button>
        </div>
      </form>
    </Section>
  );
}

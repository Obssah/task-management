"use client";

/** Admin → Attendance (SPEC.md §15.2, §15.5, §15.7): offices, entrance screens, rules, export. */
import { Copy, Download, LocateFixed, Monitor, Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { requestExportAction } from "@/app/actions/reports";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { toast } from "@/lib/toast";
import { timeAgo } from "@/lib/utils";
import type { AttendanceRules } from "@/server/attendance/rules";
import type { ExportRow } from "@/server/kpi/exports";
import {
  archiveOfficeAction,
  pairDisplayAction,
  revokeDisplayAction,
  saveAttendanceRulesAction,
  saveOfficeAction,
} from "./attendance-actions";

export interface OfficeView {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  radiusM: number;
  timezone: string;
  archived: boolean;
  displays: { id: string; label: string; lastSeenAt: string | null }[];
}

type Answer = { ok: true } | { ok: false; error: string };

/** Run an action, say how it went, refresh. True when it worked. */
function useSave() {
  const router = useRouter();
  const [busy, start] = useTransition();
  const save = (fn: () => Promise<Answer>, done: string, after?: (error: string | null) => void) =>
    start(async () => {
      const r = await fn().catch(() => ({
        ok: false as const,
        error: "That didn’t work. Refresh the page and try again.",
      }));
      if (r.ok) {
        toast(done);
        router.refresh();
      } else if (!after) toast.error(r.error);
      after?.(r.ok ? null : r.error);
    });
  return { busy, save };
}

/** A screen asks for a new code twice a minute, so three minutes of silence means trouble. */
const SILENT_MS = 3 * 60_000;

export function AttendanceSection({
  offices,
  rules,
  exports,
  timezone,
  month,
}: {
  offices: OfficeView[];
  rules: AttendanceRules;
  exports: ExportRow[];
  timezone: string;
  month: string;
}) {
  const [editing, setEditing] = useState<OfficeView | "new" | null>(null);
  return (
    <div className="max-w-4xl space-y-10 px-4 py-6 sm:px-6">
      <section aria-labelledby="offices-h" className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 id="offices-h" className="text-base font-semibold">
              Offices
            </h2>
            <p className="text-fg-muted text-sm">
              People clock in inside the radius around the pin, with the code on the entrance
              screen.
            </p>
          </div>
          <Button size="sm" onClick={() => setEditing("new")}>
            <Plus /> Add an office
          </Button>
        </div>
        {offices.length === 0 ? (
          <p className="text-fg-subtle text-sm">
            No office yet. Add one so that people can clock in.
          </p>
        ) : (
          <ul className="space-y-3">
            {offices.map((o) => (
              <Office key={o.id} office={o} onEdit={() => setEditing(o)} />
            ))}
          </ul>
        )}
        <Modal
          open={editing !== null}
          onOpenChange={(o) => !o && setEditing(null)}
          title={editing === "new" || !editing ? "Add an office" : `Edit ${editing.name}`}
        >
          {editing && (
            <OfficeForm
              office={editing === "new" ? null : editing}
              timezone={timezone}
              onDone={() => setEditing(null)}
            />
          )}
        </Modal>
      </section>
      <Rules rules={rules} />
      <MonthlyExport exports={exports} month={month} />
    </div>
  );
}

function Office({ office: o, onEdit }: { office: OfficeView; onEdit: () => void }) {
  const { busy, save } = useSave();
  const [pairing, setPairing] = useState(false);
  return (
    <li className="border-border rounded-md border text-sm">
      <div className="flex flex-wrap items-start gap-x-3 gap-y-2 px-3 py-2.5">
        <div className="min-w-0 flex-1">
          <p className="font-medium">
            {o.name}
            {o.archived && <span className="text-fg-subtle font-normal"> (archived)</span>}
          </p>
          <p className="text-fg-muted tabular">
            {o.latitude.toFixed(5)}, {o.longitude.toFixed(5)} · within {o.radiusM} m · {o.timezone}
          </p>
        </div>
        <div className="flex gap-1">
          {!o.archived && (
            <Button size="sm" variant="ghost" onClick={onEdit}>
              Edit<span className="sr-only"> {o.name}</span>
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => {
              if (
                !o.archived &&
                !window.confirm(
                  `Archive ${o.name}? Nobody can clock in there, and its screens stop.`,
                )
              )
                return;
              save(
                () => archiveOfficeAction(o.id, !o.archived),
                o.archived ? `${o.name} restored.` : `${o.name} archived.`,
              );
            }}
          >
            {o.archived ? "Restore" : "Archive"}
            <span className="sr-only"> {o.name}</span>
          </Button>
        </div>
      </div>
      {!o.archived && (
        <div className="border-border space-y-2 border-t px-3 py-2.5">
          {o.displays.length === 0 && (
            <p className="text-fg-muted">
              No entrance screen yet. Nobody can clock in without one.
            </p>
          )}
          {o.displays.length > 0 && (
            <ul aria-label={`Entrance screens of ${o.name}`} className="space-y-1">
              {o.displays.map((d) => (
                <li key={d.id} className="flex items-center gap-2">
                  <Monitor className="text-fg-subtle size-4 shrink-0" aria-hidden />
                  <span className="min-w-0 flex-1">
                    {d.label} <LastSeen at={d.lastSeenAt} />
                  </span>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => {
                      if (window.confirm(`Remove ${d.label}? It stops showing codes at once.`))
                        save(() => revokeDisplayAction(d.id), `${d.label} removed.`);
                    }}
                  >
                    Remove<span className="sr-only"> {d.label}</span>
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <Button size="sm" onClick={() => setPairing(true)}>
            <Plus /> Add an entrance screen
          </Button>
          <PairDialog office={o} open={pairing} onOpenChange={setPairing} />
        </div>
      )}
    </li>
  );
}

/** Rendered in the browser only, because "2m ago" depends on when it is read. */
function LastSeen({ at }: { at: string | null }) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const first = window.setTimeout(tick, 0);
    const every = window.setInterval(tick, 30_000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(every);
    };
  }, []);
  if (!at) return <span className="text-fg-muted">not opened yet</span>;
  if (now === null) return null;
  return now - Date.parse(at) > SILENT_MS ? (
    <span className="text-warning">silent, last seen {timeAgo(at, now)}</span>
  ) : (
    <span className="text-success">showing codes</span>
  );
}

function PairDialog({
  office,
  open,
  onOpenChange,
}: {
  office: OfficeView;
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const close = () => {
    setUrl(null);
    setError(null);
    onOpenChange(false);
    router.refresh();
  };
  return (
    <Modal
      open={open}
      onOpenChange={(o) => (o ? onOpenChange(true) : close())}
      title={url ? "Open this link on the screen" : `Add an entrance screen to ${office.name}`}
      description={
        url
          ? "It’s shown only now. Anyone who has it can see the entrance codes, so keep it to the screen."
          : "Any tablet or monitor with a browser works."
      }
    >
      {url ? (
        <div className="grid gap-3">
          <Input readOnly value={url} aria-label="Link for the screen" className="font-mono" />
          <div className="flex justify-end gap-2">
            <Button
              onClick={() =>
                void navigator.clipboard.writeText(url).then(
                  () => toast("Link copied."),
                  () => toast.error("Copy it by hand: the browser didn’t allow it."),
                )
              }
            >
              <Copy /> Copy link
            </Button>
            <Button variant="primary" onClick={close}>
              Done
            </Button>
          </div>
        </div>
      ) : (
        <form
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            const label = String(new FormData(e.currentTarget).get("label"));
            start(async () => {
              const r = await pairDisplayAction(office.id, label).catch(() => null);
              if (r?.ok) setUrl(r.url);
              else setError(r?.error ?? "That didn’t work. Try again.");
            });
          }}
        >
          <label className="grid gap-1 text-sm">
            <span className="font-medium">Name of the screen</span>
            <Input name="label" required maxLength={60} placeholder="For example: Front door" />
          </label>
          <Problem text={error} />
          <div className="flex justify-end gap-2">
            <Button onClick={close}>Cancel</Button>
            <Button type="submit" variant="primary" disabled={busy}>
              Create link
            </Button>
          </div>
        </form>
      )}
    </Modal>
  );
}

const Problem = ({ text }: { text: string | null }) =>
  text ? (
    <p role="alert" className="text-danger text-sm">
      {text}
    </p>
  ) : null;

/** "9.0108, 38.7613", as map apps copy it. */
function parsePin(text: string): { latitude: number; longitude: number } | null {
  const m = /^\s*(-?\d+(?:\.\d+)?)\s*[,\s]\s*(-?\d+(?:\.\d+)?)\s*$/.exec(text);
  return m ? { latitude: Number(m[1]), longitude: Number(m[2]) } : null;
}

function OfficeForm({
  office,
  timezone,
  onDone,
}: {
  office: OfficeView | null;
  timezone: string;
  onDone: () => void;
}) {
  const { busy, save } = useSave();
  const [error, setError] = useState<string | null>(null);
  const [pin, setPin] = useState(office ? `${office.latitude}, ${office.longitude}` : "");
  const [hint, setHint] = useState<string | null>(null);

  const locate = () => {
    setHint("Finding your location…");
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setPin(`${p.coords.latitude.toFixed(6)}, ${p.coords.longitude.toFixed(6)}`);
        setHint(`Accurate to ${Math.round(p.coords.accuracy)} m. Check it against a map.`);
      },
      () => setHint("This device couldn’t give its location. Copy the pin from a map instead."),
      { enableHighAccuracy: true, timeout: 20_000, maximumAge: 0 },
    );
  };

  return (
    <form
      className="grid gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        const at = parsePin(pin);
        if (!at) return setError("Write the pin as latitude, longitude: 9.0108, 38.7613");
        save(
          () =>
            saveOfficeAction(office?.id ?? null, {
              name: String(f.get("name")),
              ...at,
              radiusM: Number(f.get("radiusM")),
              timezone: String(f.get("timezone")),
            }),
          "Office saved.",
          (problem) => (problem ? setError(problem) : onDone()),
        );
      }}
    >
      <label className="grid gap-1 text-sm">
        <span className="font-medium">Name</span>
        <Input name="name" required maxLength={100} defaultValue={office?.name} />
      </label>
      <div className="grid gap-1 text-sm">
        <label htmlFor="office-pin" className="font-medium">
          Pin (latitude, longitude)
        </label>
        <div className="flex gap-2">
          <Input
            id="office-pin"
            value={pin}
            onChange={(e) => setPin(e.target.value)}
            required
            placeholder="9.0108, 38.7613"
            aria-describedby="office-pin-hint"
          />
          <Button onClick={locate}>
            <LocateFixed /> I’m there now
          </Button>
        </div>
        <p id="office-pin-hint" role="status" className="text-fg-muted text-xs">
          {hint ?? "Copy it from a map, or press the button on a phone inside the office."}
        </p>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <label className="grid gap-1 text-sm">
          <span className="font-medium">Radius in metres</span>
          <Input
            name="radiusM"
            type="number"
            min={20}
            max={2000}
            required
            defaultValue={office?.radiusM ?? 100}
          />
        </label>
        <label className="grid gap-1 text-sm">
          <span className="font-medium">Time zone</span>
          <Input name="timezone" required defaultValue={office?.timezone ?? timezone} />
        </label>
      </div>
      <Problem text={error} />
      <div className="flex justify-end gap-2">
        <Button onClick={onDone}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={busy}>
          Save office
        </Button>
      </div>
    </form>
  );
}

const RULES: { key: keyof AttendanceRules; label: string; hint: string }[] = [
  { key: "graceMin", label: "Grace period (minutes)", hint: "Late counts only after this." },
  {
    key: "lunchMaxMin",
    label: "Longest lunch (minutes)",
    hint: "A longer one is flagged for the manager.",
  },
  {
    key: "accuracyM",
    label: "Location accuracy (metres)",
    hint: "A vaguer reading is accepted but flagged.",
  },
  {
    key: "autoCloseMin",
    label: "Close forgotten days after (minutes)",
    hint: "Counted from the end of the working day.",
  },
  {
    key: "photoDays",
    label: "Keep photos for (days)",
    hint: "Photos already taken keep their date.",
  },
];

function Rules({ rules }: { rules: AttendanceRules }) {
  const { busy, save } = useSave();
  const [error, setError] = useState<string | null>(null);
  return (
    <section aria-labelledby="rules-h" className="space-y-3">
      <div>
        <h2 id="rules-h" className="text-base font-semibold">
          Rules
        </h2>
        <p className="text-fg-muted text-sm">
          Used from the next punch on. Working hours come from each person’s schedule.
        </p>
      </div>
      <form
        className="grid gap-4 sm:grid-cols-3"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          save(
            () =>
              saveAttendanceRulesAction(
                Object.fromEntries(RULES.map((r) => [r.key, Number(f.get(r.key))])),
              ),
            "Attendance rules saved.",
            setError,
          );
        }}
      >
        {RULES.map((r) => (
          <label key={r.key} className="text-sm">
            <span className="mb-1 block font-medium">{r.label}</span>
            <Input name={r.key} type="number" min={0} required defaultValue={rules[r.key]} />
            <span className="text-fg-subtle mt-1 block text-xs">{r.hint}</span>
          </label>
        ))}
        <div className="space-y-2 sm:col-span-3">
          <Problem text={error} />
          <Button type="submit" size="sm" variant="primary" disabled={busy}>
            Save rules
          </Button>
        </div>
      </form>
    </section>
  );
}

const FORMATS = ["XLSX", "CSV", "PDF"] as const;

function MonthlyExport({ exports, month }: { exports: ExportRow[]; month: string }) {
  const { busy, save } = useSave();
  const router = useRouter();
  const building = exports.some((e) => e.state === "QUEUED" || e.state === "RUNNING");
  useEffect(() => {
    if (!building) return;
    const t = window.setInterval(() => router.refresh(), 2_000);
    return () => window.clearInterval(t);
  }, [building, router]);
  return (
    <section aria-labelledby="export-h" className="space-y-3">
      <div>
        <h2 id="export-h" className="text-base font-semibold">
          Monthly export
        </h2>
        <p className="text-fg-muted text-sm">
          A summary per person and a line per day, for payroll. Links work for 7 days.
        </p>
      </div>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          save(
            () =>
              requestExportAction(String(f.get("format")), {
                kind: "attendance",
                month: String(f.get("month")),
              }),
            "Building the export…",
          );
        }}
      >
        <label className="grid gap-1 text-sm">
          <span className="font-medium">Month</span>
          <Input type="month" name="month" defaultValue={month} max={month} required />
        </label>
        <label className="grid gap-1 text-sm">
          <span className="font-medium">Format</span>
          <select
            name="format"
            className="border-border-strong bg-bg-elevated text-fg h-8 rounded-md border px-2 text-sm"
          >
            {FORMATS.map((f) => (
              <option key={f}>{f}</option>
            ))}
          </select>
        </label>
        <Button type="submit" variant="primary" disabled={busy}>
          Export
        </Button>
      </form>
      {exports.length > 0 && (
        <ul
          aria-label="Attendance exports"
          aria-live="polite"
          className="divide-border border-border divide-y rounded-md border text-sm"
        >
          {exports.map((e) => (
            <li key={e.id} className="flex items-center justify-between gap-3 px-3 py-2">
              <span className="min-w-0 truncate">{e.name}</span>
              {e.state === "DONE" ? (
                <a
                  href={`/api/exports/${e.id}`}
                  className="text-accent-text inline-flex shrink-0 items-center gap-1 hover:underline"
                >
                  <Download className="size-4" aria-hidden /> Download
                  <span className="sr-only"> {e.name}</span>
                </a>
              ) : (
                <span className={e.state === "FAILED" ? "text-danger" : "text-fg-muted"}>
                  {e.state === "FAILED"
                    ? (e.error ?? "Failed")
                    : e.state === "EXPIRED"
                      ? "Expired"
                      : "Building…"}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

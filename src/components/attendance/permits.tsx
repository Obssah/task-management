"use client";

/** Field permits of the team: grant one for a range of days, or end one (SPEC.md §15.4). */
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { dayLabel } from "@/lib/attendance-view";
import { toast } from "@/lib/toast";
import { call } from "./api";
import { selectClass } from "./correction-dialog";

interface Permit {
  id: string;
  person: string;
  startDate: string;
  endDate: string;
  reason: string;
}

export function Permits({
  permits,
  people,
  today,
}: {
  permits: Permit[];
  people: { id: string; name: string }[];
  today: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function grant(f: FormData) {
    setBusy(true);
    setError(null);
    const r = await call("/permits", Object.fromEntries(f));
    setBusy(false);
    if (!r.ok) return setError(r.error);
    toast("Field permit granted.");
    setOpen(false);
    router.refresh();
  }

  async function end(p: Permit) {
    if (!window.confirm(`End ${p.person}’s field permit now? Punches already made stay.`)) return;
    setBusy(true);
    const r = await call("/permits", { step: "revoke", id: p.id });
    setBusy(false);
    if (!r.ok) return void toast.error(r.error);
    toast("Field permit ended.");
    router.refresh();
  }

  return (
    <section aria-labelledby="permits-h" className="space-y-3 px-4 py-6 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 id="permits-h" className="text-base font-semibold">
            Field permits
          </h2>
          <p className="text-fg-muted text-sm">
            On these days a person can clock in away from the office. Their location is recorded.
          </p>
        </div>
        <Button size="sm" onClick={() => setOpen(true)}>
          Grant a permit
        </Button>
      </div>
      {permits.length === 0 ? (
        <p className="text-fg-subtle text-sm">No permits now or coming up.</p>
      ) : (
        <ul className="divide-border border-border divide-y rounded-md border text-sm">
          {permits.map((p) => (
            <li key={p.id} className="flex items-start gap-3 px-3 py-2.5">
              <div className="min-w-0 flex-1">
                <p>
                  <span className="font-medium">{p.person}</span>{" "}
                  <span className="text-fg-muted">
                    {dayLabel(p.startDate)}
                    {p.endDate !== p.startDate && ` to ${dayLabel(p.endDate)}`}
                  </span>
                </p>
                <p className="text-fg-muted">{p.reason}</p>
              </div>
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => void end(p)}>
                End<span className="sr-only"> {p.person}’s permit</span>
              </Button>
            </li>
          ))}
        </ul>
      )}
      <Modal
        open={open}
        onOpenChange={(o) => {
          setOpen(o);
          setError(null);
        }}
        title="Grant a field permit"
        description="At most 31 days. The fingerprint and the photo are still required."
      >
        <form
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void grant(new FormData(e.currentTarget));
          }}
        >
          <label className="grid gap-1 text-sm">
            <span className="font-medium">Person</span>
            <select name="userId" className={selectClass} required>
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="grid gap-1 text-sm">
              <span className="font-medium">First day</span>
              <Input type="date" name="startDate" defaultValue={today} required />
            </label>
            <label className="grid gap-1 text-sm">
              <span className="font-medium">Last day</span>
              <Input type="date" name="endDate" defaultValue={today} min={today} required />
            </label>
          </div>
          <label className="grid gap-1 text-sm">
            <span className="font-medium">Where will they be?</span>
            <Input
              name="reason"
              required
              minLength={3}
              maxLength={500}
              placeholder="For example: client visit in Adama"
            />
          </label>
          {error && (
            <p role="alert" className="text-danger text-sm">
              {error}
            </p>
          )}
          <div className="mt-1 flex justify-end gap-2">
            <Button onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" variant="primary" disabled={busy}>
              Grant permit
            </Button>
          </div>
        </form>
      </Modal>
    </section>
  );
}

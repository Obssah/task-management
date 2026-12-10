"use client";

/** The decisions on the review list (SPEC.md §15.3, §15.6). */
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { clock, dayLabel } from "@/lib/attendance-view";
import { localDate } from "@/lib/domain/timer";
import { toast } from "@/lib/toast";
import { call } from "./api";
import { PunchPhoto } from "./day-details";

function useDecision() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const decide = async (path: string, body: object, done: string) => {
    setBusy(true);
    const r = await call(path, body);
    setBusy(false);
    if (r.ok) toast(done);
    else toast.error(r.error);
    // Refresh either way: someone else may have decided it already.
    router.refresh();
    return r.ok;
  };
  return { busy, decide };
}

/** One waiting thing with its two answers. `of` completes the button names for screen readers. */
function Item({
  children,
  of,
  busy,
  yes,
  onYes,
  onNo,
}: {
  children: ReactNode;
  of: string;
  busy: boolean;
  yes: string;
  onYes: () => void;
  onNo: () => void;
}) {
  return (
    <li className="flex flex-col gap-3 px-3 py-3 text-sm sm:flex-row sm:items-start">
      <div className="min-w-0 flex-1 space-y-0.5">{children}</div>
      <div className="flex shrink-0 gap-2">
        <Button disabled={busy} onClick={onNo}>
          Reject<span className="sr-only"> {of}</span>
        </Button>
        <Button variant="primary" disabled={busy} onClick={onYes}>
          {yes}
          <span className="sr-only"> {of}</span>
        </Button>
      </div>
    </li>
  );
}

export function PhoneItem({
  id,
  person,
  label,
  detail,
  warnings,
}: {
  id: string;
  person: string;
  label: string;
  detail: string;
  warnings: string[];
}) {
  const { busy, decide } = useDecision();
  const send = (approve: boolean) =>
    void decide(
      "/review",
      { step: "device", id, approve },
      approve ? `${person} can clock in with ${label} now.` : "Phone rejected.",
    );
  return (
    <Item
      of={`${person}’s phone`}
      busy={busy}
      yes="Approve"
      onYes={() => send(true)}
      onNo={() => send(false)}
    >
      <p>
        <span className="font-medium">{person}:</span> {label}
      </p>
      <p className="text-fg-muted">{detail}</p>
      {warnings.map((w) => (
        <p key={w} className="text-warning">
          {w}
        </p>
      ))}
    </Item>
  );
}

export function CorrectionItem({
  id,
  person,
  what,
  reason,
}: {
  id: string;
  person: string;
  what: string;
  reason: string;
}) {
  const { busy, decide } = useDecision();
  const [rejecting, setRejecting] = useState(false);
  return (
    <Item
      of={`${person}’s request`}
      busy={busy}
      yes="Approve"
      onYes={() =>
        void decide(
          "/corrections",
          { step: "decide", id, approve: true },
          `${person}’s record is corrected.`,
        )
      }
      onNo={() => setRejecting(true)}
    >
      <p>
        <span className="font-medium">{person}:</span> {what}
      </p>
      <p className="text-fg-muted">{reason}</p>
      <Modal
        open={rejecting}
        onOpenChange={setRejecting}
        title="Reject this request?"
        description={`${person}: ${what}`}
      >
        <form
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            const comment = String(new FormData(e.currentTarget).get("comment"));
            void decide(
              "/corrections",
              { step: "decide", id, approve: false, comment },
              "Request rejected.",
            ).then((ok) => ok && setRejecting(false));
          }}
        >
          <label className="grid gap-1 text-sm">
            <span className="font-medium">Why?</span>
            <Input name="comment" required minLength={3} maxLength={500} autoFocus />
          </label>
          <div className="flex justify-end gap-2">
            <Button onClick={() => setRejecting(false)}>Cancel</Button>
            <Button type="submit" variant="danger" disabled={busy}>
              Reject request
            </Button>
          </div>
        </form>
      </Modal>
    </Item>
  );
}

export function FlaggedPunchItem({
  id,
  person,
  timezone,
  what,
  flags,
  place,
  hasPhoto,
}: {
  id: string;
  person: string;
  timezone: string;
  what: string;
  flags: string[];
  place: string;
  hasPhoto: boolean;
}) {
  const { busy, decide } = useDecision();
  const [earlier, setEarlier] = useState<{ punchId: string; at: string }[] | null>(null);
  const send = (approve: boolean) =>
    void decide(
      "/review",
      { step: "punch", id, approve },
      approve ? "Punch accepted." : "Punch rejected. It no longer counts.",
    );
  const compare = async () => {
    const r = await call<{ photos: { punchId: string; at: string }[] }>(
      `/review?earlier=${id}`,
      undefined,
      "GET",
    );
    setEarlier(r.ok ? r.photos : []);
  };
  return (
    <Item
      of={`${person}’s punch`}
      busy={busy}
      yes="Accept"
      onYes={() => send(true)}
      onNo={() => send(false)}
    >
      <p>
        <span className="font-medium">{person}:</span> {what}
      </p>
      {flags.map((f) => (
        <p key={f} className="text-warning">
          {f}
        </p>
      ))}
      <p className="text-fg-muted">{place}</p>
      {!hasPhoto ? (
        <p className="text-fg-subtle">No photo any more.</p>
      ) : earlier === null ? (
        <Button size="sm" className="mt-1" onClick={() => void compare()}>
          Compare photos
        </Button>
      ) : (
        <ul className="flex flex-wrap gap-3 pt-1">
          <li>
            <PunchPhoto punchId={id} alt={`${person}, this punch`} shown />
            <p className="mt-1 text-xs font-medium">This punch</p>
          </li>
          {earlier.map((e) => {
            const when = `${dayLabel(localDate(new Date(e.at), timezone))}, ${clock(e.at, timezone)}`;
            return (
              <li key={e.punchId}>
                <PunchPhoto punchId={e.punchId} alt={`${person}, ${when}`} shown />
                <p className="text-fg-muted mt-1 text-xs">{when}</p>
              </li>
            );
          })}
        </ul>
      )}
    </Item>
  );
}

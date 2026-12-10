"use client";

/**
 * The person's attendance phone (SPEC.md §15.3, §15.9). First the notice: what is recorded and
 * who sees it. Then this phone makes a passkey, and the manager approves it.
 */
import { startRegistration } from "@simplewebauthn/browser";
import { CheckCircle2, Clock3, Smartphone } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "@/lib/toast";
import type { PhoneView } from "@/server/attendance/me";
import { call, passkeyProblem } from "./api";

type RegistrationOptions = Parameters<typeof startRegistration>[0]["optionsJSON"];

export function PhoneSetup({
  noticeAccepted,
  photoDays,
  active,
  pending,
}: {
  noticeAccepted: boolean;
  photoDays: number;
  active: PhoneView | null;
  pending: PhoneView | null;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [registering, setRegistering] = useState(false);

  async function accept() {
    setBusy(true);
    setError(null);
    const r = await call("/device", { step: "notice" });
    setBusy(false);
    if (!r.ok) return setError(r.error);
    router.refresh();
  }

  async function register(label: string) {
    setBusy(true);
    setError(null);
    const problem = await (async () => {
      const begun = await call<{ options: RegistrationOptions }>("/device", { step: "begin" });
      if (!begun.ok) return begun.error;
      let response;
      try {
        response = await startRegistration({ optionsJSON: begun.options });
      } catch (e) {
        return passkeyProblem(e);
      }
      const done = await call("/device", { step: "finish", response, label });
      return done.ok ? null : done.error;
    })();
    setBusy(false);
    if (problem) return setError(problem);
    setRegistering(false);
    toast("Phone registered. Your manager has been asked to approve it.");
    router.refresh();
  }

  async function remove(phone: PhoneView) {
    if (!window.confirm(`Remove ${phone.label}? You can’t clock in with it any more.`)) return;
    setBusy(true);
    const r = await call("/review", { step: "revoke-device", id: phone.id });
    setBusy(false);
    if (!r.ok) return setError(r.error);
    toast("Phone removed.");
    router.refresh();
  }

  const problem = error && (
    <p role="alert" className="text-danger text-sm">
      {error}
    </p>
  );

  if (!noticeAccepted)
    return (
      <section aria-labelledby="notice-h" className="max-w-xl space-y-4 px-4 py-6 sm:px-6">
        <h2 id="notice-h" className="text-xl font-semibold">
          Before your first clock in
        </h2>
        <p className="text-base">Each time you clock in or out, or take lunch, we record:</p>
        <ul className="list-disc space-y-1.5 pl-5 text-base">
          <li>the time, from our server’s clock</li>
          <li>where your phone is at that moment, and never in between</li>
          <li>a photo from your phone’s front camera, deleted after {photoDays} days</li>
          <li>which phone you used and its internet address</li>
        </ul>
        <p className="text-base">
          You, your reporting manager and Admins can see this. Nobody else. Your fingerprint or face
          stays on your phone: we only learn that the phone recognised you.
        </p>
        {problem}
        <Button
          variant="primary"
          className="h-11 w-full text-base sm:w-auto sm:px-6"
          disabled={busy}
          onClick={() => void accept()}
        >
          I understand and accept
        </Button>
      </section>
    );

  return (
    <div className="max-w-xl space-y-6 px-4 py-6 sm:px-6">
      {active && (
        <PhoneRow
          icon={<CheckCircle2 className="text-success size-5 shrink-0" aria-hidden />}
          phone={active}
          status="Approved. You clock in with this phone."
          busy={busy}
          onRemove={() => void remove(active)}
        />
      )}
      {pending && (
        <PhoneRow
          icon={<Clock3 className="text-info size-5 shrink-0" aria-hidden />}
          phone={pending}
          status={
            active
              ? "Waiting for your manager. When it’s approved it replaces your current phone."
              : "Waiting for your manager to approve it."
          }
          busy={busy}
          onRemove={() => void remove(pending)}
        />
      )}

      {!active && !pending ? (
        <RegisterForm busy={busy} onRegister={register} title="Register this phone">
          {problem}
        </RegisterForm>
      ) : registering ? (
        <RegisterForm busy={busy} onRegister={register} title="Register a new phone">
          {problem}
        </RegisterForm>
      ) : (
        <div className="space-y-2">
          {problem}
          <p className="text-fg-muted text-sm">
            New phone? Open this page on the new phone and register it there.
          </p>
          <Button onClick={() => setRegistering(true)}>Register a different phone</Button>
        </div>
      )}
    </div>
  );
}

function PhoneRow({
  icon,
  phone,
  status,
  busy,
  onRemove,
}: {
  icon: React.ReactNode;
  phone: PhoneView;
  status: string;
  busy: boolean;
  onRemove: () => void;
}) {
  return (
    <div className="border-border flex items-start gap-3 rounded-md border p-4">
      {icon}
      <div className="min-w-0 flex-1">
        <p className="text-base font-medium">{phone.label}</p>
        <p className="text-fg-muted text-sm">{status}</p>
      </div>
      <Button size="sm" variant="ghost" disabled={busy} onClick={onRemove}>
        Remove<span className="sr-only"> {phone.label}</span>
      </Button>
    </div>
  );
}

function RegisterForm({
  title,
  busy,
  onRegister,
  children,
}: {
  title: string;
  busy: boolean;
  onRegister: (label: string) => Promise<void>;
  children: React.ReactNode;
}) {
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        void onRegister(String(new FormData(e.currentTarget).get("label")));
      }}
    >
      <div className="space-y-1">
        <h2 className="flex items-center gap-2 text-xl font-semibold">
          <Smartphone className="size-5" aria-hidden /> {title}
        </h2>
        <p className="text-fg-muted text-base">
          Do this on the phone you carry to work. It will ask for your fingerprint, face or screen
          lock, the same as each time you clock in. Then your manager approves it.
        </p>
      </div>
      <label className="grid gap-1">
        <span className="text-sm font-medium">Name of the phone</span>
        <Input
          name="label"
          required
          maxLength={60}
          placeholder="For example: Samsung A54"
          className="h-11 text-base"
        />
      </label>
      {children}
      <Button
        type="submit"
        variant="primary"
        className="h-11 w-full text-base sm:w-auto sm:px-6"
        disabled={busy}
      >
        {busy ? "Waiting for your phone…" : "Register this phone"}
      </Button>
    </form>
  );
}

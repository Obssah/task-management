"use client";

import { ShieldCheck } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "@/lib/toast";
import { FormError, postAuth } from "@/components/auth/auth-card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type Step =
  | { kind: "idle" }
  | { kind: "password"; mode: "enable" | "disable" }
  | { kind: "scan"; uri: string; qr: string; secret: string; codes: string[] }
  | { kind: "codes"; codes: string[] };

export function TwoFactorPanel({ enabled }: { enabled: boolean }) {
  const router = useRouter();
  const [step, setStep] = useState<Step>({ kind: "idle" });
  const [error, setError] = useState<string | null>(null);

  async function withPassword(form: FormData, mode: "enable" | "disable") {
    setError(null);
    const password = form.get("password");
    if (mode === "disable") {
      const r = await postAuth("/two-factor/disable", { password });
      if (!r.ok) return setError("That password isn’t right.");
      toast("Two-factor authentication turned off");
      setStep({ kind: "idle" });
      return router.refresh();
    }
    const r = await postAuth("/two-factor/enable", { password });
    if (!r.ok || typeof r.data.totpURI !== "string") return setError("That password isn’t right.");
    const uri = r.data.totpURI;
    // The QR library loads only on this step.
    const QR = await import("qrcode");
    const qr = await QR.toDataURL(uri, { margin: 1, width: 200 });
    setStep({
      kind: "scan",
      uri,
      qr,
      secret: new URL(uri).searchParams.get("secret") ?? "",
      codes: (r.data.backupCodes as string[]) ?? [],
    });
  }

  async function verify(form: FormData, codes: string[]) {
    setError(null);
    const r = await postAuth("/two-factor/verify-totp", {
      code: String(form.get("code")).replace(/\s/g, ""),
    });
    if (!r.ok)
      return setError("That code isn’t right. Codes change every 30 seconds; try the current one.");
    setStep({ kind: "codes", codes });
  }

  return (
    <section aria-labelledby="tfa-h" className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 id="tfa-h" className="flex items-center gap-2 text-base font-semibold">
            Two-factor authentication
            {enabled && (
              <span className="text-success inline-flex items-center gap-1 text-xs font-medium">
                <ShieldCheck className="size-3.5" aria-hidden /> On
              </span>
            )}
          </h2>
          <p className="text-fg-muted text-sm">
            A code from an authenticator app is needed each time you sign in.
          </p>
        </div>
        {step.kind === "idle" && (
          <Button
            size="sm"
            variant={enabled ? "secondary" : "primary"}
            onClick={() => setStep({ kind: "password", mode: enabled ? "disable" : "enable" })}
          >
            {enabled ? "Turn off" : "Set up"}
          </Button>
        )}
      </div>

      {step.kind === "password" && (
        <form
          action={(f) => withPassword(f, step.mode)}
          className="border-border grid max-w-sm gap-3 rounded-md border p-4"
        >
          <FormError message={error} />
          <label className="grid gap-1">
            <span className="text-sm font-medium">Confirm your password</span>
            <Input
              name="password"
              type="password"
              autoComplete="current-password"
              required
              autoFocus
            />
          </label>
          <div className="flex gap-2">
            <Button onClick={() => setStep({ kind: "idle" })}>Cancel</Button>
            <Button type="submit" variant={step.mode === "disable" ? "danger" : "primary"}>
              {step.mode === "disable" ? "Turn off" : "Continue"}
            </Button>
          </div>
        </form>
      )}

      {step.kind === "scan" && (
        <form
          action={(f) => verify(f, step.codes)}
          className="border-border grid gap-4 rounded-md border p-4 sm:grid-cols-[200px_1fr]"
        >
          {/* eslint-disable-next-line @next/next/no-img-element -- data URL generated on the client */}
          <img
            src={step.qr}
            alt="QR code to add this account to your authenticator app"
            width={200}
            height={200}
            className="rounded bg-white"
          />
          <div className="grid content-start gap-3">
            <p className="text-fg-muted text-sm">
              Scan the code with your authenticator app, or enter this key:
            </p>
            <code className="bg-bg-muted rounded px-2 py-1 font-mono text-sm break-all">
              {step.secret}
            </code>
            <FormError message={error} />
            <label className="grid gap-1">
              <span className="text-sm font-medium">6-digit code from the app</span>
              <Input
                name="code"
                required
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9 ]{6,7}"
              />
            </label>
            <Button type="submit" variant="primary" className="w-fit">
              Turn on
            </Button>
          </div>
        </form>
      )}

      {step.kind === "codes" && (
        <div className="border-border grid gap-3 rounded-md border p-4">
          <p className="text-sm font-medium">
            Two-factor authentication is on. Save these recovery codes now.
          </p>
          <p className="text-fg-muted text-sm">
            Each works once if you lose your phone. They won’t be shown again.
          </p>
          <ul className="grid grid-cols-2 gap-1 font-mono text-sm sm:grid-cols-5">
            {step.codes.map((c) => (
              <li key={c} className="bg-bg-muted rounded px-2 py-1 text-center">
                {c}
              </li>
            ))}
          </ul>
          <Button
            variant="primary"
            className="w-fit"
            onClick={() => {
              setStep({ kind: "idle" });
              router.refresh();
            }}
          >
            I’ve saved them
          </Button>
        </div>
      )}
    </section>
  );
}

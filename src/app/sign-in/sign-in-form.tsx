"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { FormError, postAuth } from "@/components/auth/auth-card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const PROVIDER_LABEL = { google: "Google", microsoft: "Microsoft" } as const;

export function SignInForm({
  next,
  providers,
  initialError,
}: {
  next: string;
  providers: Array<"google" | "microsoft">;
  initialError: string | null;
}) {
  const router = useRouter();
  const [step, setStep] = useState<"password" | "code">("password");
  const [useRecovery, setUseRecovery] = useState(false);
  const [error, setError] = useState<string | null>(initialError);
  const [busy, setBusy] = useState(false);

  const done = () => {
    router.replace(next);
    router.refresh();
  };

  async function onPassword(form: FormData) {
    setBusy(true);
    setError(null);
    const r = await postAuth("/sign-in/email", {
      email: form.get("email"),
      password: form.get("password"),
      rememberMe: true,
    });
    setBusy(false);
    if (r.ok && r.data.twoFactorRedirect) return setStep("code");
    if (r.ok) return done();
    setError(
      r.status === 401
        ? "Email or password is incorrect."
        : typeof r.data.message === "string"
          ? r.data.message
          : "Something went wrong. Try again.",
    );
  }

  async function onCode(form: FormData) {
    setBusy(true);
    setError(null);
    const code = String(form.get("code") ?? "").replace(/\s/g, "");
    const r = await postAuth(
      useRecovery ? "/two-factor/verify-backup-code" : "/two-factor/verify-totp",
      { code },
    );
    setBusy(false);
    if (r.ok) return done();
    setError(
      useRecovery
        ? "That recovery code isn’t valid or was already used."
        : "That code isn’t right. Check your authenticator app and try again.",
    );
  }

  async function onSso(provider: "google" | "microsoft") {
    setError(null);
    const r = await postAuth("/sign-in/social", {
      provider,
      callbackURL: next,
      errorCallbackURL: "/sign-in?error=sso",
    });
    if (r.ok && typeof r.data.url === "string") window.location.assign(r.data.url);
    else setError("We couldn’t reach that sign-in provider. Try again.");
  }

  if (step === "code") {
    return (
      <form action={onCode} className="grid gap-3">
        <FormError message={error} />
        <label className="grid gap-1">
          <span className="text-sm font-medium">
            {useRecovery ? "Recovery code" : "6-digit code from your authenticator app"}
          </span>
          <Input
            name="code"
            required
            autoFocus
            autoComplete="one-time-code"
            inputMode={useRecovery ? "text" : "numeric"}
            pattern={useRecovery ? undefined : "[0-9 ]{6,7}"}
          />
        </label>
        <Button type="submit" variant="primary" disabled={busy} className="w-full">
          Verify
        </Button>
        <button
          type="button"
          className="text-accent-text text-sm hover:underline"
          onClick={() => setUseRecovery((v) => !v)}
        >
          {useRecovery ? "Use your authenticator app instead" : "Use a recovery code instead"}
        </button>
      </form>
    );
  }

  return (
    <div className="grid gap-4">
      <FormError message={error} />
      {providers.length > 0 && (
        <>
          <div className="grid gap-2">
            {providers.map((p) => (
              <Button key={p} className="w-full" onClick={() => onSso(p)}>
                Continue with {PROVIDER_LABEL[p]}
              </Button>
            ))}
          </div>
          <div className="text-fg-subtle flex items-center gap-3 text-xs">
            <span className="bg-border h-px flex-1" /> or <span className="bg-border h-px flex-1" />
          </div>
        </>
      )}
      <form action={onPassword} className="grid gap-3">
        <label className="grid gap-1">
          <span className="text-sm font-medium">Work email</span>
          <Input name="email" type="email" autoComplete="email" required autoFocus />
        </label>
        <div className="grid gap-1">
          <div className="flex items-center justify-between">
            <label htmlFor="password" className="text-sm font-medium">
              Password
            </label>
            <Link href="/forgot-password" className="text-accent-text text-xs hover:underline">
              Forgot password?
            </Link>
          </div>
          <Input
            id="password"
            name="password"
            type="password"
            autoComplete="current-password"
            required
          />
        </div>
        <Button type="submit" variant="primary" disabled={busy} className="mt-1 w-full">
          {busy ? "Signing in…" : "Sign in"}
        </Button>
      </form>
    </div>
  );
}

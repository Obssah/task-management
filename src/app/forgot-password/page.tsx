"use client";

import Link from "next/link";
import { useState } from "react";
import { AuthCard, postAuth } from "@/components/auth/auth-card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export default function ForgotPassword() {
  const [sent, setSent] = useState(false);
  return (
    <AuthCard
      title="Reset your password"
      subtitle="We’ll email you a link that works for one hour."
    >
      {sent ? (
        // Same message whether or not the account exists, so emails can’t be discovered.
        <p role="status" className="text-fg-muted text-sm">
          If an account exists for that email, a reset link is on its way. Check your inbox.{" "}
          <Link href="/sign-in" className="text-accent-text underline">
            Back to sign in
          </Link>
        </p>
      ) : (
        <form
          className="grid gap-3"
          action={async (form) => {
            await postAuth("/request-password-reset", {
              email: form.get("email"),
              redirectTo: `${window.location.origin}/reset-password`,
            });
            setSent(true);
          }}
        >
          <label className="grid gap-1">
            <span className="text-sm font-medium">Work email</span>
            <Input name="email" type="email" autoComplete="email" required autoFocus />
          </label>
          <Button type="submit" variant="primary" className="w-full">
            Send reset link
          </Button>
          <Link href="/sign-in" className="text-accent-text text-center text-sm hover:underline">
            Back to sign in
          </Link>
        </form>
      )}
    </AuthCard>
  );
}

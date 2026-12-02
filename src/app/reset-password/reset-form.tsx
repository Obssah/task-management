"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { FormError, postAuth } from "@/components/auth/auth-card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export function ResetForm({ token }: { token: string }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="grid gap-3"
      action={async (form) => {
        const password = String(form.get("password"));
        if (password !== form.get("confirm")) return setError("The two passwords don’t match.");
        const r = await postAuth("/reset-password", { newPassword: password, token });
        if (r.ok) router.replace("/sign-in");
        else
          setError(
            typeof r.data.message === "string"
              ? r.data.message
              : "That link has expired. Request a new one.",
          );
      }}
    >
      <FormError message={error} />
      <PasswordFields />
      <Button type="submit" variant="primary" className="w-full">
        Save new password
      </Button>
    </form>
  );
}

export function PasswordFields() {
  return (
    <>
      <label className="grid gap-1">
        <span className="text-sm font-medium">New password</span>
        <Input
          name="password"
          type="password"
          autoComplete="new-password"
          minLength={12}
          maxLength={128}
          required
          aria-describedby="pw-hint"
        />
        <span id="pw-hint" className="text-fg-subtle text-xs">
          At least 12 characters. A short sentence works well.
        </span>
      </label>
      <label className="grid gap-1">
        <span className="text-sm font-medium">Repeat password</span>
        <Input name="confirm" type="password" autoComplete="new-password" required />
      </label>
    </>
  );
}

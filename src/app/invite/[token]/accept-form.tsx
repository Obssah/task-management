"use client";

import { useState } from "react";
import { FormError } from "@/components/auth/auth-card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PasswordFields } from "@/app/reset-password/reset-form";
import { acceptInvitationAction } from "./actions";

export function AcceptForm({ token, name }: { token: string; name: string }) {
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="grid gap-3"
      action={async (form) => {
        if (form.get("password") !== form.get("confirm"))
          return setError("The two passwords don’t match.");
        const r = await acceptInvitationAction(
          token,
          String(form.get("name")),
          String(form.get("password")),
        );
        if (r?.error) setError(r.error);
      }}
    >
      <FormError message={error} />
      <label className="grid gap-1">
        <span className="text-sm font-medium">Your name</span>
        <Input name="name" defaultValue={name} required maxLength={100} autoComplete="name" />
      </label>
      <PasswordFields />
      <Button type="submit" variant="primary" className="w-full">
        Create account
      </Button>
    </form>
  );
}

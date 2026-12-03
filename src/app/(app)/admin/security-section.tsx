"use client";

import { useState, useTransition } from "react";
import { toast } from "@/lib/toast";
import { Button } from "@/components/ui/button";
import { updateSecurityAction } from "./actions";

type OrgRole = "SUPER_ADMIN" | "ADMIN" | "MEMBER" | "GUEST";
const ROLES: { id: OrgRole; label: string }[] = [
  { id: "SUPER_ADMIN", label: "Super Admins" },
  { id: "ADMIN", label: "Admins" },
  { id: "MEMBER", label: "Members" },
  { id: "GUEST", label: "Guests" },
];

export function SecuritySection({
  allowedEmailDomains,
  require2faRoles,
  require2faRestricted,
}: {
  allowedEmailDomains: string[];
  require2faRoles: OrgRole[];
  require2faRestricted: boolean;
}) {
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <form
      className="max-w-2xl space-y-8 px-4 py-6 sm:px-6"
      action={(f) =>
        start(async () => {
          setError(null);
          const r = await updateSecurityAction({
            allowedEmailDomains: String(f.get("domains") ?? "").split(/[\s,]+/),
            require2faRoles: f.getAll("roles").map(String),
            require2faRestricted: f.get("restricted") === "on",
          });
          if (r.ok) toast("Security settings saved. Change recorded in the audit log.");
          else setError(r.error);
        })
      }
    >
      {error && (
        <p
          role="alert"
          className="border-danger/30 bg-danger-subtle text-danger rounded-md border px-3 py-2 text-sm"
        >
          {error}
        </p>
      )}
      <section className="space-y-2" aria-labelledby="tfa-req-h">
        <h2 id="tfa-req-h" className="text-base font-semibold">
          Require two-factor authentication
        </h2>
        <p className="text-fg-muted text-sm">
          People in these groups must set up 2FA before they can use the app.
        </p>
        <div className="grid gap-2">
          {ROLES.map((r) => (
            <label key={r.id} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                name="roles"
                value={r.id}
                defaultChecked={require2faRoles.includes(r.id)}
              />
              {r.label}
            </label>
          ))}
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="restricted" defaultChecked={require2faRestricted} />
            Members of any restricted workspace
          </label>
        </div>
      </section>
      <section className="space-y-2" aria-labelledby="dom-h">
        <h2 id="dom-h" className="text-base font-semibold">
          Allowed email domains
        </h2>
        <p className="text-fg-muted text-sm">
          Only these domains can be invited or sign in with Google or Microsoft. Leave empty to
          allow any.
        </p>
        <textarea
          name="domains"
          defaultValue={allowedEmailDomains.join("\n")}
          rows={3}
          placeholder="company.com"
          aria-label="Allowed email domains, one per line"
          className="border-border-strong bg-bg-elevated text-fg placeholder:text-fg-subtle w-full max-w-sm rounded-md border px-2.5 py-1.5 text-sm"
        />
      </section>
      <Button type="submit" variant="primary" disabled={pending}>
        {pending ? "Saving…" : "Save"}
      </Button>
    </form>
  );
}

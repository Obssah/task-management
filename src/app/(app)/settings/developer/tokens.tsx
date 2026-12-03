"use client";

import { Check, Copy, KeyRound, Plus } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "@/lib/toast";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { EmptyState } from "@/components/ui/misc";
import { createTokenAction, revokeTokenAction } from "./actions";

export interface TokenRow {
  id: string;
  name: string;
  prefix: string;
  scopes: string[];
  createdAt: string;
  expiresAt: string | null;
  lastUsedAt: string | null;
}

const date = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium" });
const EXPIRY = [
  ["7", "7 days"],
  ["30", "30 days"],
  ["90", "90 days"],
  ["365", "1 year"],
  ["never", "No expiry"],
] as const;
const selectClass =
  "h-8 rounded-md border border-border-strong bg-bg-elevated px-2 text-sm text-fg focus-visible:border-accent";

export function TokenList({
  tokens,
  scopes,
}: {
  tokens: TokenRow[];
  scopes: { key: string; label: string }[];
}) {
  const [creating, setCreating] = useState(false);
  const [pending, start] = useTransition();
  const revoke = (t: TokenRow) => {
    if (!confirm(`Revoke “${t.name}”? Anything using it stops working at once.`)) return;
    start(async () => {
      const r = await revokeTokenAction(t.id);
      if (r.ok) toast(`Revoked “${t.name}”`);
      else toast.error("Couldn’t revoke that token. Reload and try again.");
    });
  };
  return (
    <div className="space-y-3">
      {tokens.length === 0 ? (
        <div className="border-border rounded-md border">
          <EmptyState
            icon={<KeyRound />}
            title="No tokens yet."
            action={
              <Button size="sm" variant="primary" onClick={() => setCreating(true)}>
                <Plus /> New token
              </Button>
            }
          />
        </div>
      ) : (
        <>
          <ul
            aria-label="Your API tokens"
            className="divide-border border-border divide-y rounded-md border"
          >
            {tokens.map((t) => {
              const expired = t.expiresAt !== null && new Date(t.expiresAt) < new Date();
              return (
                <li key={t.id} className="flex flex-wrap items-center gap-3 px-3 py-2.5">
                  <KeyRound className="text-fg-subtle size-4" aria-hidden />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm">
                      <span className="font-medium">{t.name}</span>{" "}
                      <code className="text-fg-subtle text-xs">{t.prefix}…</code>
                      {t.scopes.map((s) => (
                        <span
                          key={s}
                          className="bg-bg-muted text-fg-muted ml-2 rounded px-1.5 py-0.5 text-xs"
                        >
                          {s}
                        </span>
                      ))}
                    </p>
                    <p className="text-fg-subtle text-xs">
                      Created {date.format(new Date(t.createdAt))} ·{" "}
                      {t.lastUsedAt
                        ? `last used ${date.format(new Date(t.lastUsedAt))}`
                        : "never used"}{" "}
                      ·{" "}
                      {t.expiresAt === null ? (
                        "no expiry"
                      ) : expired ? (
                        <span className="text-danger">expired</span>
                      ) : (
                        `expires ${date.format(new Date(t.expiresAt))}`
                      )}
                    </p>
                  </div>
                  <Button size="sm" variant="ghost" disabled={pending} onClick={() => revoke(t)}>
                    Revoke
                  </Button>
                </li>
              );
            })}
          </ul>
          <Button size="sm" onClick={() => setCreating(true)}>
            <Plus /> New token
          </Button>
        </>
      )}
      <CreateTokenDialog open={creating} onOpenChange={setCreating} scopes={scopes} />
    </div>
  );
}

function CreateTokenDialog({
  open,
  onOpenChange,
  scopes,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  scopes: { key: string; label: string }[];
}) {
  const [token, setToken] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [pending, start] = useTransition();
  const close = (o: boolean) => {
    onOpenChange(o);
    if (!o) {
      setToken(null);
      setError(null);
      setCopied(false);
    }
  };
  return (
    <Modal
      open={open}
      onOpenChange={close}
      // Closing by accident would lose the only copy of the token.
      dismissible={!token}
      title={token ? "Copy your token now" : "New API token"}
      description={
        token
          ? "This is the only time it’s shown. Store it somewhere safe, like a password manager or your tool’s secret settings."
          : "Name it after the script or tool that will use it, so you know what to revoke later."
      }
    >
      {token ? (
        <div className="grid gap-3">
          <div className="flex gap-2">
            <Input
              readOnly
              value={token}
              aria-label="API token"
              className="font-mono text-xs"
              onFocus={(e) => e.currentTarget.select()}
            />
            <Button
              aria-label="Copy token"
              onClick={async () => {
                await navigator.clipboard.writeText(token).catch(() => {});
                setCopied(true);
              }}
            >
              {copied ? <Check /> : <Copy />}
            </Button>
          </div>
          <p className="text-fg-muted text-xs">
            Send it as <code>Authorization: Bearer {token.slice(0, 7)}…</code>
          </p>
          <div className="flex justify-end">
            <Button variant="primary" onClick={() => close(false)}>
              I’ve copied it
            </Button>
          </div>
        </div>
      ) : (
        <form
          className="grid gap-4"
          action={(f) =>
            start(async () => {
              setError(null);
              const exp = String(f.get("expiry"));
              const r = await createTokenAction({
                name: String(f.get("name") ?? ""),
                scopes: f.getAll("scope").map(String),
                expiresInDays: exp === "never" ? null : Number(exp),
              });
              if (r.ok) setToken(r.token);
              else setError(r.error);
            })
          }
        >
          <label className="grid gap-1 text-sm">
            <span className="font-medium">Name</span>
            <Input name="name" required maxLength={80} placeholder="e.g. Weekly report script" />
          </label>
          <fieldset className="grid gap-2 text-sm">
            <legend className="mb-1 font-medium">Access</legend>
            {scopes.map((s) => (
              <label key={s.key} className="flex items-start gap-2">
                <input
                  type="checkbox"
                  name="scope"
                  value={s.key}
                  defaultChecked={s.key === "read"}
                  className="accent-accent mt-0.5"
                />
                <span>
                  <span className="font-medium capitalize">{s.key}</span>
                  <span className="text-fg-muted block text-xs">{s.label}</span>
                </span>
              </label>
            ))}
          </fieldset>
          <label className="grid gap-1 text-sm">
            <span className="font-medium">Expires</span>
            <select name="expiry" defaultValue="90" className={selectClass}>
              {EXPIRY.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </label>
          {error && (
            <p role="alert" className="text-danger text-sm">
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => close(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={pending}>
              {pending ? "Creating…" : "Create token"}
            </Button>
          </div>
        </form>
      )}
    </Modal>
  );
}

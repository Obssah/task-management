"use client";

import { Check, Copy, Search, ShieldCheck, UserPlus } from "lucide-react";
import { useMemo, useState, useTransition } from "react";
import { toast } from "@/lib/toast";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Avatar } from "@/components/ui/misc";
import { cn } from "@/lib/utils";
import {
  changeRoleAction,
  deactivateAction,
  inviteAction,
  reactivateAction,
  revokeInvitationAction,
  setManagerAction,
  erasePersonAction,
} from "./actions";

type OrgRole = "SUPER_ADMIN" | "ADMIN" | "MEMBER" | "GUEST";
const ROLE_LABEL: Record<OrgRole, string> = {
  SUPER_ADMIN: "Super Admin",
  ADMIN: "Admin",
  MEMBER: "Member",
  GUEST: "Guest",
};

export interface AdminUserRow {
  id: string;
  name: string;
  initials: string;
  email: string;
  orgRole: OrgRole;
  managerId: string | null;
  active: boolean;
  twoFactor: boolean;
  lastActive: string | null;
  erased: boolean;
}

interface PendingInvitation {
  id: string;
  email: string;
  name: string;
  orgRole: OrgRole;
  expiresAt: string;
}

const selectClass =
  "h-8 max-w-44 rounded-md border border-border-strong bg-bg-elevated px-2 text-sm text-fg disabled:opacity-60";
const dateFmt = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium" });

export function UsersSection({
  users,
  invitations,
  meId,
  isSuper,
}: {
  users: AdminUserRow[];
  invitations: PendingInvitation[];
  meId: string;
  isSuper: boolean;
}) {
  const [q, setQ] = useState("");
  const [inviting, setInviting] = useState(false);
  const [confirm, setConfirm] = useState<AdminUserRow | null>(null);
  const [erasing, setErasing] = useState<AdminUserRow | null>(null);
  const [pending, start] = useTransition();
  const managers = useMemo(() => users.filter((u) => u.active && u.orgRole !== "GUEST"), [users]);
  const rows = users.filter((u) => `${u.name} ${u.email}`.toLowerCase().includes(q.toLowerCase()));
  const roleOptions: OrgRole[] = isSuper
    ? ["SUPER_ADMIN", "ADMIN", "MEMBER", "GUEST"]
    : ["MEMBER", "GUEST"];
  const canEditRole = (u: AdminUserRow) =>
    isSuper || (u.orgRole !== "ADMIN" && u.orgRole !== "SUPER_ADMIN");

  function act(p: Promise<{ ok: boolean; error?: string }>, success: string) {
    start(async () => {
      const r = await p;
      if (r.ok) toast(success);
      else toast.error(r.error ?? "That didn’t work.");
    });
  }

  return (
    <div className="space-y-6 px-4 py-6 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="relative w-full max-w-xs">
          <Search
            className="text-fg-subtle pointer-events-none absolute top-2 left-2.5 size-4"
            aria-hidden
          />
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search people"
            aria-label="Search people"
            className="pl-8"
          />
        </div>
        <Button variant="primary" size="sm" onClick={() => setInviting(true)}>
          <UserPlus /> Invite people
        </Button>
      </div>

      <div
        tabIndex={0}
        role="region"
        aria-label="People"
        className="border-border overflow-x-auto rounded-md border"
      >
        <table className="w-full min-w-[820px] text-sm">
          <thead>
            <tr className="border-border text-fg-subtle h-9 border-b text-xs">
              <th scope="col" className="px-3 text-left font-medium">
                Name
              </th>
              <th scope="col" className="px-3 text-left font-medium">
                Role
              </th>
              <th scope="col" className="px-3 text-left font-medium">
                Reports to
              </th>
              <th scope="col" className="px-3 text-left font-medium">
                Last active
              </th>
              <th scope="col" className="px-3 text-left font-medium">
                Status
              </th>
              <th scope="col" className="px-3 text-right font-medium">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody aria-busy={pending}>
            {rows.map((u) => (
              <tr
                key={u.id}
                className={cn(
                  "border-border h-12 border-b last:border-0",
                  !u.active && "text-fg-subtle",
                )}
              >
                <th scope="row" className="px-3 text-left font-normal">
                  <span className="flex items-center gap-2">
                    <Avatar person={u} />
                    <span className="min-w-0">
                      <span className="block truncate">
                        {u.name}
                        {u.id === meId && (
                          <span className="text-fg-subtle ml-1 text-xs">(you)</span>
                        )}
                      </span>
                      <span className="text-fg-subtle block truncate text-xs">{u.email}</span>
                    </span>
                  </span>
                </th>
                <td className="px-3">
                  {canEditRole(u) && u.active ? (
                    <select
                      aria-label={`Role for ${u.name}`}
                      className={selectClass}
                      value={u.orgRole}
                      disabled={pending}
                      onChange={(e) =>
                        act(
                          changeRoleAction(u.id, e.target.value),
                          `${u.name} is now ${ROLE_LABEL[e.target.value as OrgRole]}`,
                        )
                      }
                    >
                      {(roleOptions.includes(u.orgRole)
                        ? roleOptions
                        : [u.orgRole, ...roleOptions]
                      ).map((r) => (
                        <option key={r} value={r}>
                          {ROLE_LABEL[r]}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <span className="text-fg-muted">{ROLE_LABEL[u.orgRole]}</span>
                  )}
                </td>
                <td className="px-3">
                  {u.orgRole === "GUEST" || !u.active ? (
                    <span className="text-fg-subtle">—</span>
                  ) : (
                    <select
                      aria-label={`Manager for ${u.name}`}
                      className={selectClass}
                      value={u.managerId ?? ""}
                      disabled={pending}
                      onChange={(e) =>
                        act(
                          setManagerAction(u.id, e.target.value || null),
                          `Reporting line updated for ${u.name}`,
                        )
                      }
                    >
                      <option value="">No manager</option>
                      {managers
                        .filter((m) => m.id !== u.id)
                        .map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.name}
                          </option>
                        ))}
                    </select>
                  )}
                </td>
                <td className="text-fg-muted tabular px-3">
                  {u.lastActive ? dateFmt.format(new Date(u.lastActive)) : "—"}
                </td>
                <td className="px-3">
                  <span className="inline-flex items-center gap-2">
                    {u.active ? "Active" : "Deactivated"}
                    {u.twoFactor && (
                      <span
                        className="text-success inline-flex items-center gap-0.5 text-xs"
                        title="Two-factor authentication on"
                      >
                        <ShieldCheck className="size-3.5" aria-hidden />
                        2FA
                      </span>
                    )}
                  </span>
                </td>
                <td className="px-3 text-right">
                  {u.id !== meId &&
                    (u.active
                      ? canEditRole(u) && (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => setConfirm(u)}
                            disabled={pending}
                          >
                            Deactivate
                          </Button>
                        )
                      : canEditRole(u) &&
                        !u.erased && (
                          <span className="inline-flex gap-1">
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => act(reactivateAction(u.id), `${u.name} reactivated`)}
                              disabled={pending}
                            >
                              Reactivate
                            </Button>
                            {isSuper && (
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => setErasing(u)}
                                disabled={pending}
                              >
                                Erase
                              </Button>
                            )}
                          </span>
                        ))}
                </td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={6} className="text-fg-muted px-3 py-8 text-center text-sm">
                  No one matches “{q}”.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {invitations.length > 0 && (
        <section aria-labelledby="inv-h" className="space-y-2">
          <h2 id="inv-h" className="text-sm font-medium">
            Pending invitations
          </h2>
          <ul className="divide-border border-border divide-y rounded-md border">
            {invitations.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center gap-3 px-3 py-2 text-sm">
                <span className="min-w-0 flex-1 truncate">
                  {i.name} <span className="text-fg-subtle">· {i.email}</span>
                </span>
                <span className="text-fg-muted">{ROLE_LABEL[i.orgRole]}</span>
                <span className="text-fg-subtle text-xs">
                  Expires {dateFmt.format(new Date(i.expiresAt))}
                </span>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={pending}
                  onClick={() => act(revokeInvitationAction(i.id), "Invitation withdrawn")}
                >
                  Withdraw
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <Modal
        open={!!erasing}
        onOpenChange={(o) => !o && setErasing(null)}
        title={`Erase ${erasing?.name ?? ""}?`}
        description="Their name and email are replaced with a pseudonym everywhere, and their sign-in details, devices and activity signals are deleted. Tasks, comments, time and the audit log stay, credited to the pseudonym. This can’t be undone."
      >
        <div className="flex justify-end gap-2">
          <Button onClick={() => setErasing(null)}>Cancel</Button>
          <Button
            variant="danger"
            onClick={() => {
              if (erasing) act(erasePersonAction(erasing.id), `${erasing.name} erased`);
              setErasing(null);
            }}
          >
            Erase permanently
          </Button>
        </div>
      </Modal>

      <InviteDialog
        open={inviting}
        onOpenChange={setInviting}
        roleOptions={roleOptions}
        managers={managers}
      />

      <Modal
        open={!!confirm}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={`Deactivate ${confirm?.name ?? ""}?`}
        description="They’re signed out everywhere and can’t sign in. Their running timer stops, their open tasks are flagged for reassignment, and their direct reports move to their manager. History is kept, and you can reactivate them later."
      >
        <div className="flex justify-end gap-2">
          <Button onClick={() => setConfirm(null)}>Cancel</Button>
          <Button
            variant="danger"
            onClick={() => {
              if (confirm) act(deactivateAction(confirm.id), `${confirm.name} deactivated`);
              setConfirm(null);
            }}
          >
            Deactivate
          </Button>
        </div>
      </Modal>
    </div>
  );
}

function InviteDialog({
  open,
  onOpenChange,
  roleOptions,
  managers,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  roleOptions: OrgRole[];
  managers: AdminUserRow[];
}) {
  const [error, setError] = useState<string | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const close = (o: boolean) => {
    onOpenChange(o);
    if (!o) {
      setError(null);
      setLink(null);
      setCopied(false);
    }
  };
  return (
    <Modal
      open={open}
      onOpenChange={close}
      title={link ? "Invitation sent" : "Invite someone"}
      description={
        link
          ? "We emailed them this link. You can also share it yourself; it works once, for 7 days."
          : "They’ll get an email with a link to set their password."
      }
    >
      {link ? (
        <div className="grid gap-3">
          <div className="flex gap-2">
            <Input
              readOnly
              value={link}
              aria-label="Invitation link"
              onFocus={(e) => e.currentTarget.select()}
            />
            <Button
              aria-label="Copy link"
              onClick={async () => {
                await navigator.clipboard.writeText(link).catch(() => {});
                setCopied(true);
              }}
            >
              {copied ? <Check /> : <Copy />}
            </Button>
          </div>
          <div className="flex justify-end">
            <Button variant="primary" onClick={() => close(false)}>
              Done
            </Button>
          </div>
        </div>
      ) : (
        <form
          className="grid gap-3"
          action={async (f) => {
            setBusy(true);
            setError(null);
            const r = await inviteAction({
              email: String(f.get("email")),
              name: String(f.get("name")),
              orgRole: String(f.get("role")),
              reportingManagerId: String(f.get("manager") || "") || null,
            });
            setBusy(false);
            if (r.ok) setLink(r.link);
            else setError(r.error);
          }}
        >
          {error && (
            <p
              role="alert"
              className="border-danger/30 bg-danger-subtle text-danger rounded-md border px-3 py-2 text-sm"
            >
              {error}
            </p>
          )}
          <label className="grid gap-1">
            <span className="text-sm font-medium">Email</span>
            <Input name="email" type="email" required autoFocus />
          </label>
          <label className="grid gap-1">
            <span className="text-sm font-medium">Name</span>
            <Input name="name" required maxLength={100} />
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="grid gap-1">
              <span className="text-sm font-medium">Role</span>
              <select name="role" defaultValue="MEMBER" className={cn(selectClass, "max-w-none")}>
                {roleOptions.map((r) => (
                  <option key={r} value={r}>
                    {ROLE_LABEL[r]}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid gap-1">
              <span className="text-sm font-medium">Reports to</span>
              <select name="manager" defaultValue="" className={cn(selectClass, "max-w-none")}>
                <option value="">No manager</option>
                {managers.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Button onClick={() => close(false)}>Cancel</Button>
            <Button type="submit" variant="primary" disabled={busy}>
              {busy ? "Sending…" : "Send invitation"}
            </Button>
          </div>
        </form>
      )}
    </Modal>
  );
}

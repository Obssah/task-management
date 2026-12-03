"use client";

import { Globe, Lock, Plus, ShieldCheck } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "@/lib/toast";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Avatar } from "@/components/ui/misc";
import {
  addMemberAction,
  changeMemberRoleAction,
  createWorkspaceAction,
  removeMemberAction,
} from "./actions";

type Visibility = "PUBLIC" | "PRIVATE" | "RESTRICTED";
type WsRole = "MANAGER" | "MEMBER" | "VIEWER";
const VIS = {
  PUBLIC: {
    icon: Globe,
    label: "Public",
    hint: "Every member of the organisation can find and join it.",
  },
  PRIVATE: {
    icon: Lock,
    label: "Private",
    hint: "Only its members can see it. Workspace managers invite.",
  },
  RESTRICTED: {
    icon: ShieldCheck,
    label: "Restricted",
    hint: "Invisible to non-members, including Admins. Only a Super Admin changes membership.",
  },
} as const;
const ROLE_LABEL: Record<WsRole, string> = {
  MANAGER: "Workspace manager",
  MEMBER: "Member",
  VIEWER: "Viewer",
};
const selectClass =
  "h-8 rounded-md border border-border-strong bg-bg-elevated px-2 text-sm text-fg disabled:opacity-60";

export interface AdminWorkspace {
  id: string;
  name: string;
  visibility: Visibility;
  canManage: boolean;
  isMember: boolean;
  members: { userId: string; name: string; initials: string; email: string; role: WsRole }[];
}

export function WorkspacesSection({
  workspaces,
  people,
  isSuper,
}: {
  workspaces: AdminWorkspace[];
  people: { id: string; name: string; email: string }[];
  isSuper: boolean;
}) {
  const [creating, setCreating] = useState(false);
  const [pending, start] = useTransition();
  const act = (p: Promise<{ ok: boolean; error?: string }>, success: string) =>
    start(async () => {
      const r = await p;
      if (r.ok) toast(success);
      else toast.error(r.error ?? "That didn’t work.");
    });

  return (
    <div className="space-y-6 px-4 py-6 sm:px-6">
      <div className="flex justify-end">
        <Button variant="primary" size="sm" onClick={() => setCreating(true)}>
          <Plus /> New workspace
        </Button>
      </div>
      {workspaces.map((w) => {
        const V = VIS[w.visibility];
        const nonMembers = people.filter((p) => !w.members.some((m) => m.userId === p.id));
        return (
          <section
            key={w.id}
            aria-labelledby={`ws-${w.id}`}
            className="border-border rounded-md border"
          >
            <header className="border-border flex flex-wrap items-center gap-2 border-b px-3 py-2">
              <h2 id={`ws-${w.id}`} className="text-sm font-semibold">
                {w.name}
              </h2>
              <span className="text-fg-muted inline-flex items-center gap-1 text-xs" title={V.hint}>
                <V.icon className="size-3.5" aria-hidden /> {V.label}
              </span>
              {w.visibility === "RESTRICTED" && !w.isMember && (
                <span className="text-fg-subtle text-xs">
                  You manage membership but can’t see its content unless you add yourself.
                </span>
              )}
              <span className="text-fg-subtle tabular ml-auto text-xs">
                {w.members.length} members
              </span>
            </header>
            <ul className="divide-border divide-y">
              {w.members.map((m) => (
                <li key={m.userId} className="flex flex-wrap items-center gap-3 px-3 py-2 text-sm">
                  <Avatar person={{ id: m.userId, name: m.name, initials: m.initials }} size="sm" />
                  <span className="min-w-0 flex-1 truncate">
                    {m.name} <span className="text-fg-subtle">· {m.email}</span>
                  </span>
                  {w.canManage ? (
                    <>
                      <select
                        aria-label={`Role of ${m.name} in ${w.name}`}
                        className={selectClass}
                        value={m.role}
                        disabled={pending}
                        onChange={(e) =>
                          act(
                            changeMemberRoleAction(w.id, m.userId, e.target.value),
                            `${m.name} is now ${ROLE_LABEL[e.target.value as WsRole]}`,
                          )
                        }
                      >
                        {(Object.keys(ROLE_LABEL) as WsRole[]).map((r) => (
                          <option key={r} value={r}>
                            {ROLE_LABEL[r]}
                          </option>
                        ))}
                      </select>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={pending}
                        onClick={() =>
                          act(
                            removeMemberAction(w.id, m.userId),
                            `${m.name} removed from ${w.name}`,
                          )
                        }
                      >
                        Remove
                      </Button>
                    </>
                  ) : (
                    <span className="text-fg-muted">{ROLE_LABEL[m.role]}</span>
                  )}
                </li>
              ))}
            </ul>
            {w.canManage && nonMembers.length > 0 && (
              <form
                className="border-border flex flex-wrap items-center gap-2 border-t px-3 py-2"
                action={(f) =>
                  act(
                    addMemberAction(w.id, String(f.get("user")), String(f.get("role"))),
                    "Member added",
                  )
                }
              >
                <select
                  name="user"
                  required
                  aria-label={`Person to add to ${w.name}`}
                  className={selectClass}
                  defaultValue=""
                >
                  <option value="" disabled>
                    Add a person…
                  </option>
                  {nonMembers.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
                <select name="role" aria-label="Role" className={selectClass} defaultValue="MEMBER">
                  {(Object.keys(ROLE_LABEL) as WsRole[]).map((r) => (
                    <option key={r} value={r}>
                      {ROLE_LABEL[r]}
                    </option>
                  ))}
                </select>
                <Button type="submit" size="sm" disabled={pending}>
                  Add
                </Button>
              </form>
            )}
          </section>
        );
      })}

      <Modal
        open={creating}
        onOpenChange={setCreating}
        title="New workspace"
        description="You’ll be its first workspace manager."
      >
        <form
          className="grid gap-3"
          action={(f) => {
            act(
              createWorkspaceAction(String(f.get("name")), String(f.get("visibility"))),
              "Workspace created",
            );
            setCreating(false);
          }}
        >
          <label className="grid gap-1">
            <span className="text-sm font-medium">Name</span>
            <Input name="name" required maxLength={80} autoFocus />
          </label>
          <fieldset className="grid gap-2">
            <legend className="mb-1 text-sm font-medium">Who can see it</legend>
            {(Object.keys(VIS) as Visibility[])
              .filter((v) => v !== "RESTRICTED" || isSuper)
              .map((v) => (
                <label key={v} className="flex items-start gap-2 text-sm">
                  <input
                    type="radio"
                    name="visibility"
                    value={v}
                    defaultChecked={v === "PUBLIC"}
                    className="mt-1"
                  />
                  <span>
                    <span className="font-medium">{VIS[v].label}</span>
                    <span className="text-fg-muted block text-xs">{VIS[v].hint}</span>
                  </span>
                </label>
              ))}
          </fieldset>
          <div className="flex justify-end gap-2">
            <Button onClick={() => setCreating(false)}>Cancel</Button>
            <Button type="submit" variant="primary">
              Create
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

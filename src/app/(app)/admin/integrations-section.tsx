"use client";

/**
 * Admin → Integrations (SPEC.md §10, §13.5, §2.2). Release 2 features are off until an Admin
 * turns them on; a workspace can differ from the organisation; integrations reach a Restricted
 * workspace only where the Super Admin has opened it.
 */
import { Lock } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { toast } from "@/lib/toast";
import { setFeatureFlagAction, setRestrictedIntegrationAction } from "./actions";

export interface IntegrationsView {
  flags: { key: string; label: string; offered: boolean; enabled: boolean }[];
  workspaceFlags: string[];
  workspaces: {
    id: string;
    name: string;
    restricted: boolean;
    allowed: string[];
    overrides: Record<string, boolean | undefined>;
  }[];
  canOpenRestricted: boolean;
  restrictedKinds: { key: string; label: string }[];
}

const selectClass =
  "h-7 rounded-md border border-border-strong bg-bg-elevated px-1.5 text-xs text-fg disabled:opacity-60";

export function IntegrationsSection({ view }: { view: IntegrationsView }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const save = (fn: () => Promise<{ ok: boolean; error?: string }>, done: string) =>
    start(async () => {
      const r = await fn();
      if (r.ok) {
        toast(done);
        router.refresh();
      } else toast.error(r.error ?? "That didn’t work.");
    });
  const label = (k: string) => view.flags.find((f) => f.key === k)?.label ?? k;
  const wsFlags = view.workspaceFlags.filter((k) => view.flags.find((f) => f.key === k)?.offered);
  const restricted = view.workspaces.filter((w) => w.restricted);

  return (
    <div className="max-w-4xl space-y-10 px-4 py-6 sm:px-6">
      <section aria-labelledby="int-org-h" className="space-y-3">
        <div>
          <h2 id="int-org-h" className="text-base font-semibold">
            Features for the organisation
          </h2>
          <p className="text-fg-muted text-sm">
            Each feature is off until you turn it on. Everything still follows each person’s access:
            an integration never sees more than the person who set it up.
          </p>
        </div>
        <ul className="divide-border border-border divide-y rounded-md border">
          {view.flags.map((f) => (
            <li key={f.key} className="flex items-center gap-3 px-3 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">{f.label}</p>
                {!f.offered && (
                  <p className="text-fg-subtle text-xs">Not offered by this server yet.</p>
                )}
              </div>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  role="switch"
                  className="accent-accent size-4"
                  checked={f.enabled}
                  disabled={!f.offered || pending}
                  onChange={(e) => {
                    const on = e.currentTarget.checked;
                    save(
                      () => setFeatureFlagAction(f.key, null, on),
                      `${f.label} ${on ? "on" : "off"}`,
                    );
                  }}
                  aria-label={f.label}
                />
                <span className="text-fg-muted w-6 text-xs">{f.enabled ? "On" : "Off"}</span>
              </label>
            </li>
          ))}
        </ul>
      </section>

      {wsFlags.length > 0 && view.workspaces.length > 0 && (
        <section aria-labelledby="int-ws-h" className="space-y-3">
          <div>
            <h2 id="int-ws-h" className="text-base font-semibold">
              Workspace exceptions
            </h2>
            <p className="text-fg-muted text-sm">
              A workspace follows the organisation unless you set it here.
            </p>
          </div>
          <div className="border-border overflow-x-auto rounded-md border">
            <table className="w-full text-sm">
              <thead className="text-fg-muted text-left text-xs">
                <tr className="border-border border-b">
                  <th scope="col" className="px-3 py-2 font-medium">
                    Workspace
                  </th>
                  {wsFlags.map((k) => (
                    <th key={k} scope="col" className="px-3 py-2 font-medium">
                      {label(k)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-border divide-y">
                {view.workspaces.map((w) => (
                  <tr key={w.id}>
                    <th scope="row" className="px-3 py-2 text-left font-normal">
                      <span className="inline-flex items-center gap-1.5">
                        {w.restricted && (
                          <Lock className="text-fg-subtle size-3.5" aria-label="Restricted" />
                        )}
                        {w.name}
                      </span>
                    </th>
                    {wsFlags.map((k) => {
                      const v = w.overrides[k];
                      const orgOn = view.flags.find((f) => f.key === k)?.enabled;
                      return (
                        <td key={k} className="px-3 py-2">
                          <select
                            className={selectClass}
                            aria-label={`${label(k)} in ${w.name}`}
                            value={v === undefined ? "inherit" : v ? "on" : "off"}
                            disabled={pending}
                            onChange={(e) => {
                              const next = e.currentTarget.value;
                              save(
                                () =>
                                  setFeatureFlagAction(
                                    k,
                                    w.id,
                                    next === "inherit" ? null : next === "on",
                                  ),
                                `${label(k)} in ${w.name} saved`,
                              );
                            }}
                          >
                            <option value="inherit">Default ({orgOn ? "on" : "off"})</option>
                            <option value="on">On</option>
                            <option value="off">Off</option>
                          </select>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {restricted.length > 0 && (
        <section aria-labelledby="int-r-h" className="space-y-3">
          <div>
            <h2 id="int-r-h" className="text-base font-semibold">
              Restricted workspaces
            </h2>
            <p className="text-fg-muted text-sm">
              Integrations can’t reach a Restricted workspace, even for its members, until the Super
              Admin opens it to that kind of integration.
              {!view.canOpenRestricted && " Only the Super Admin can change this."}
            </p>
          </div>
          <ul className="divide-border border-border divide-y rounded-md border">
            {restricted.map((w) => (
              <li key={w.id} className="space-y-2 px-3 py-2.5">
                <p className="flex items-center gap-1.5 text-sm font-medium">
                  <Lock className="text-fg-subtle size-3.5" aria-hidden /> {w.name}
                </p>
                <div className="flex flex-wrap gap-x-5 gap-y-1.5">
                  {view.restrictedKinds.map((k) => (
                    <label key={k.key} className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        className="accent-accent"
                        checked={w.allowed.includes(k.key)}
                        disabled={!view.canOpenRestricted || pending}
                        onChange={(e) => {
                          const on = e.currentTarget.checked;
                          save(
                            () => setRestrictedIntegrationAction(w.id, k.key, on),
                            `${k.label} ${on ? "allowed in" : "kept out of"} ${w.name}`,
                          );
                        }}
                      />
                      {k.label}
                    </label>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

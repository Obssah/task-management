"use client";

/**
 * Workspace integrations (SPEC.md §10): webhooks, Slack and Teams posts, and automation rules.
 * Everything here acts with its creator's or owner's access, which the screen says plainly.
 */
import { Check, ChevronRight, Copy, Plus, Trash2, Webhook, Workflow, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "@/lib/toast";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { EmptyState } from "@/components/ui/misc";
import type { listAutomations } from "@/server/integrations/automations";
import type { listHooks } from "@/server/integrations/webhooks";
import type { Action, Condition } from "@/lib/domain/automations";
import { cn } from "@/lib/utils";
import {
  createHookAction,
  createRuleAction,
  deleteHookAction,
  deleteRuleAction,
  rotateHookSecretAction,
  setRuleEnabledAction,
  testHookAction,
  updateHookAction,
  updateRuleAction,
} from "./actions";

type Hooks = NonNullable<Awaited<ReturnType<typeof listHooks>>>;
type Rules = NonNullable<Awaited<ReturnType<typeof listAutomations>>>;
type Rule = Rules["rules"][number];
type Opt = { id: string; name: string };
type Ev = { key: string; label: string };

const sel =
  "h-8 rounded-md border border-border-strong bg-bg-elevated px-2 text-sm text-fg disabled:opacity-60";
const KIND = { WEBHOOK: "Webhook", SLACK: "Slack", TEAMS: "Teams" } as const;
const PRIORITY = { URGENT: "Urgent", HIGH: "High", MEDIUM: "Medium", LOW: "Low" } as const;
const when = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" });

interface Props {
  workspaceId: string;
  hooks: Hooks;
  rules: Rules;
  events: Ev[];
  statuses: Opt[];
  projects: Opt[];
  people: Opt[];
}

function useSave() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const save = (
    fn: () => Promise<{ ok: boolean; error?: string }>,
    done: string,
    after?: () => void,
  ) =>
    start(async () => {
      const r = await fn();
      if (r.ok) {
        toast(done);
        after?.();
        router.refresh();
      } else toast.error(r.error ?? "That didn’t work.");
    });
  return { pending, save };
}

function Off({ children }: { children: React.ReactNode }) {
  return <p className="border-border text-fg-muted rounded-md border p-3 text-sm">{children}</p>;
}

function SecretOnce({ secret, onDone }: { secret: string; onDone: () => void }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="grid gap-3">
      <div className="flex gap-2">
        <Input
          readOnly
          value={secret}
          aria-label="Signing secret"
          className="font-mono text-xs"
          onFocus={(e) => e.currentTarget.select()}
        />
        <Button
          aria-label="Copy secret"
          onClick={async () => {
            await navigator.clipboard.writeText(secret).catch(() => {});
            setCopied(true);
          }}
        >
          {copied ? <Check /> : <Copy />}
        </Button>
      </div>
      <p className="text-fg-muted text-xs">
        Use it to check the <code>X-Webhook-Signature</code> header. See the API documentation for
        how.
      </p>
      <div className="flex justify-end">
        <Button variant="primary" onClick={onDone}>
          I’ve copied it
        </Button>
      </div>
    </div>
  );
}

export function WorkspaceIntegrations(p: Props) {
  return (
    <div className="max-w-4xl space-y-12 px-4 py-6 sm:px-6">
      <HooksSection {...p} />
      <RulesSection {...p} />
    </div>
  );
}

// --- webhooks and chat -------------------------------------------------------------------

function HooksSection({ workspaceId, hooks, events }: Props) {
  const { pending, save } = useSave();
  const [adding, setAdding] = useState(false);
  const [secret, setSecret] = useState<string | null>(null);
  const anyOn = hooks.webhooksOn || hooks.chatOn;
  return (
    <section aria-labelledby="hooks-h" className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 id="hooks-h" className="text-base font-semibold">
            Webhooks and chat
          </h2>
          <p className="text-fg-muted text-sm">
            Send changes in this workspace to another system, a Slack channel or a Teams channel.
            Each one only sends what the person who added it can see.
          </p>
        </div>
        {anyOn && hooks.hooks.length > 0 && (
          <Button size="sm" onClick={() => setAdding(true)}>
            <Plus /> Add
          </Button>
        )}
      </div>
      {!anyOn ? (
        <Off>
          Webhooks and chat posts aren’t turned on for this workspace. An Admin can turn them on in
          Admin → Integrations.
        </Off>
      ) : hooks.hooks.length === 0 ? (
        <div className="border-border rounded-md border">
          <EmptyState
            icon={<Webhook />}
            title="Nothing connected yet."
            action={
              <Button size="sm" variant="primary" onClick={() => setAdding(true)}>
                <Plus /> Add a webhook or channel
              </Button>
            }
          />
        </div>
      ) : (
        <ul className="divide-border border-border divide-y rounded-md border">
          {hooks.hooks.map((h) => (
            <li key={h.id} className="space-y-2 px-3 py-2.5">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="bg-bg-muted text-fg-muted rounded px-1.5 py-0.5 text-xs font-medium">
                  {KIND[h.kind]}
                </span>
                <span className="text-sm font-medium">{h.name}</span>
                <span className="text-fg-subtle text-xs">{h.host}</span>
                <span className="ml-auto">
                  {!h.active ? (
                    <span className="text-fg-subtle text-xs">Off</span>
                  ) : h.failingSince ? (
                    <span className="text-danger text-xs">
                      Failing since {when.format(new Date(h.failingSince))}
                    </span>
                  ) : (
                    <span className="text-success text-xs">Active</span>
                  )}
                </span>
              </div>
              <p className="text-fg-subtle text-xs">
                {h.events.map((e) => events.find((x) => x.key === e)?.label ?? e).join(" · ")}
                {h.createdBy &&
                  ` — sends as ${h.createdBy.name}${h.createdBy.active ? "" : " (deactivated: nothing is sent)"}`}
              </p>
              <div className="flex flex-wrap gap-1">
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={pending || !h.active}
                  onClick={() => save(() => testHookAction(h.id), "Test message queued")}
                >
                  Send test
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={pending}
                  onClick={() =>
                    save(
                      () => updateHookAction(h.id, { active: !h.active }),
                      h.active ? `${h.name} turned off` : `${h.name} turned on`,
                    )
                  }
                >
                  {h.active ? "Turn off" : "Turn on"}
                </Button>
                {h.kind === "WEBHOOK" && (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={pending}
                    onClick={() => {
                      if (!confirm("Make a new signing secret? The old one stops working at once."))
                        return;
                      void rotateHookSecretAction(h.id).then((r) =>
                        r.ok ? setSecret(r.secret) : toast.error(r.error),
                      );
                    }}
                  >
                    New secret
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={pending}
                  onClick={() => {
                    if (!confirm(`Remove “${h.name}”? Nothing more is sent to it.`)) return;
                    save(() => deleteHookAction(h.id), `Removed ${h.name}`);
                  }}
                >
                  <Trash2 /> Remove
                </Button>
              </div>
              {h.deliveries.length > 0 && (
                <details className="group text-xs">
                  <summary className="text-fg-muted hover:text-fg inline-flex cursor-pointer list-none items-center gap-1">
                    <ChevronRight
                      className="size-3.5 transition-transform group-open:rotate-90"
                      aria-hidden
                    />
                    Recent deliveries
                  </summary>
                  <table className="mt-2 w-full">
                    <tbody className="divide-border divide-y">
                      {h.deliveries.map((d) => (
                        <tr key={d.id}>
                          <td className="text-fg-subtle py-1 pr-3 whitespace-nowrap">
                            {when.format(new Date(d.at))}
                          </td>
                          <td className="py-1 pr-3">{d.event}</td>
                          <td
                            className={cn(
                              "py-1 pr-3",
                              d.state === "SENT" && "text-success",
                              d.state === "FAILED" && "text-danger",
                              d.state === "PENDING" && "text-warning",
                              d.state === "SKIPPED" && "text-fg-subtle",
                            )}
                          >
                            {d.state === "PENDING" && d.attempts > 0
                              ? `Retrying (${d.attempts} tries)`
                              : d.state.charAt(0) + d.state.slice(1).toLowerCase()}
                          </td>
                          <td className="text-fg-subtle py-1">
                            {d.error ?? d.responseStatus ?? ""}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </details>
              )}
            </li>
          ))}
        </ul>
      )}
      <AddHook
        open={adding}
        onOpenChange={setAdding}
        workspaceId={workspaceId}
        events={events}
        webhooksOn={hooks.webhooksOn}
        chatOn={hooks.chatOn}
      />
      <Modal
        open={secret !== null}
        onOpenChange={() => setSecret(null)}
        dismissible={false}
        title="Copy the new signing secret"
        description="This is the only time it’s shown."
      >
        {secret && <SecretOnce secret={secret} onDone={() => setSecret(null)} />}
      </Modal>
    </section>
  );
}

function AddHook({
  open,
  onOpenChange,
  workspaceId,
  events,
  webhooksOn,
  chatOn,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  workspaceId: string;
  events: Ev[];
  webhooksOn: boolean;
  chatOn: boolean;
}) {
  const router = useRouter();
  const [kind, setKind] = useState<keyof typeof KIND>(webhooksOn ? "WEBHOOK" : "SLACK");
  const [error, setError] = useState<string | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const close = (o: boolean) => {
    onOpenChange(o);
    if (!o) {
      setError(null);
      setSecret(null);
    }
  };
  const kinds = (Object.keys(KIND) as (keyof typeof KIND)[]).filter((k) =>
    k === "WEBHOOK" ? webhooksOn : chatOn,
  );
  return (
    <Modal
      open={open}
      onOpenChange={close}
      dismissible={!secret}
      title={secret ? "Copy your signing secret" : "Connect a webhook or channel"}
      description={
        secret
          ? "This is the only time it’s shown. You can make a new one later."
          : "It will send what you can see in this workspace, for as long as you can see it."
      }
    >
      {secret ? (
        <SecretOnce secret={secret} onDone={() => close(false)} />
      ) : (
        <form
          className="grid gap-4"
          action={(f) =>
            start(async () => {
              setError(null);
              const r = await createHookAction(workspaceId, {
                kind,
                name: String(f.get("name") ?? ""),
                url: String(f.get("url") ?? ""),
                events: f.getAll("event").map(String),
              });
              if (!r.ok) return setError(r.error);
              toast("Connected");
              router.refresh();
              if (r.secret) setSecret(r.secret);
              else close(false);
            })
          }
        >
          <fieldset className="grid gap-1 text-sm">
            <legend className="mb-1 font-medium">Send to</legend>
            <div className="flex flex-wrap gap-4">
              {kinds.map((k) => (
                <label key={k} className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="kind"
                    value={k}
                    checked={kind === k}
                    onChange={() => setKind(k)}
                    className="accent-accent"
                  />
                  {k === "WEBHOOK" ? "Webhook (JSON)" : `${KIND[k]} channel`}
                </label>
              ))}
            </div>
          </fieldset>
          <label className="grid gap-1 text-sm">
            <span className="font-medium">Name</span>
            <Input name="name" required maxLength={80} placeholder="e.g. Release channel" />
          </label>
          <label className="grid gap-1 text-sm">
            <span className="font-medium">URL</span>
            <Input
              name="url"
              type="url"
              required
              inputMode="url"
              placeholder={
                kind === "SLACK"
                  ? "https://hooks.slack.com/services/…"
                  : kind === "TEAMS"
                    ? "https://….webhook.office.com/…"
                    : "https://"
              }
            />
            <span className="text-fg-subtle text-xs">
              {kind === "WEBHOOK"
                ? "Must be public HTTPS. Requests are signed and retried for about a day."
                : `Create an incoming webhook in ${KIND[kind]} and paste its URL. It’s stored encrypted.`}
            </span>
          </label>
          <fieldset className="grid gap-1.5 text-sm">
            <legend className="mb-1 font-medium">When</legend>
            {events.map((e) => (
              <label key={e.key} className="flex items-center gap-2">
                <input
                  type="checkbox"
                  name="event"
                  value={e.key}
                  defaultChecked={e.key === "task.created" || e.key === "task.status_changed"}
                  className="accent-accent"
                />
                {e.label}
              </label>
            ))}
          </fieldset>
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
              {pending ? "Connecting…" : "Connect"}
            </Button>
          </div>
        </form>
      )}
    </Modal>
  );
}

// --- automations -------------------------------------------------------------------------

function describe(
  r: { trigger: string; conditions: Condition[]; actions: Action[] },
  p: Props,
): string {
  const name = (list: Opt[], id: string) => list.find((x) => x.id === id)?.name ?? "(removed)";
  const ev = p.events.find((e) => e.key === r.trigger)?.label.replace(/^A /, "a ") ?? r.trigger;
  const cond = r.conditions.map((c) => {
    switch (c.field) {
      case "priority":
        return `priority ${c.op === "is" ? "is" : "isn’t"} ${PRIORITY[c.value]}`;
      case "status":
        return `status ${c.op === "is" ? "is" : "isn’t"} ${name(p.statuses, c.value)}`;
      case "project":
        return `project ${c.op === "is" ? "is" : "isn’t"} ${name(p.projects, c.value)}`;
      case "assignee":
        return c.op === "is_empty"
          ? "nobody is assigned"
          : `${name(p.people, c.value)} ${c.op === "includes" ? "is" : "isn’t"} assigned`;
      case "label":
        return `${c.op === "includes" ? "has" : "doesn’t have"} label “${c.value}”`;
      case "title":
        return `title contains “${c.value}”`;
    }
  });
  const act = r.actions.map((a) => {
    switch (a.type) {
      case "set_status":
        return `move to ${name(p.statuses, a.statusId)}`;
      case "set_priority":
        return `set priority to ${PRIORITY[a.priority]}`;
      case "add_assignee":
        return `assign ${name(p.people, a.userId)}`;
      case "add_label":
        return `add label “${a.label}”`;
      case "set_due_in_days":
        return a.days === 0 ? "make it due today" : `make it due in ${a.days} days`;
      case "comment":
        return "post a comment";
    }
  });
  return `When ${ev.toLowerCase()}${cond.length ? `, if ${cond.join(" and ")}` : ""}, ${act.join(", then ")}.`;
}

function RulesSection(p: Props) {
  const { pending, save } = useSave();
  const [editing, setEditing] = useState<Rule | "new" | null>(null);
  const { rules } = p;
  return (
    <section aria-labelledby="rules-h" className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 id="rules-h" className="text-base font-semibold">
            Automations
          </h2>
          <p className="text-fg-muted text-sm">
            Rules make routine changes for you. A rule acts as the person who last saved it and
            can’t do anything they couldn’t. Chains of rules stop after three steps.
          </p>
        </div>
        {rules.on && rules.rules.length > 0 && (
          <Button size="sm" onClick={() => setEditing("new")}>
            <Plus /> New rule
          </Button>
        )}
      </div>
      {!rules.on ? (
        <Off>
          Automations aren’t turned on for this workspace. An Admin can turn them on in Admin →
          Integrations.
        </Off>
      ) : rules.rules.length === 0 ? (
        <div className="border-border rounded-md border">
          <EmptyState
            icon={<Workflow />}
            title="No rules yet."
            action={
              <Button size="sm" variant="primary" onClick={() => setEditing("new")}>
                <Plus /> New rule
              </Button>
            }
          />
        </div>
      ) : (
        <ul className="divide-border border-border divide-y rounded-md border">
          {rules.rules.map((r) => (
            <li key={r.id} className="space-y-1.5 px-3 py-2.5">
              <div className="flex flex-wrap items-center gap-3">
                <span className="text-sm font-medium">{r.name}</span>
                <span className="text-fg-subtle text-xs">
                  as {r.owner} · ran {r.runCount} {r.runCount === 1 ? "time" : "times"}
                </span>
                <label className="ml-auto flex items-center gap-2 text-xs">
                  <input
                    type="checkbox"
                    role="switch"
                    className="accent-accent size-4"
                    checked={r.enabled}
                    disabled={pending}
                    aria-label={`${r.name} on`}
                    onChange={(e) => {
                      const on = e.currentTarget.checked;
                      save(() => setRuleEnabledAction(r.id, on), `${r.name} ${on ? "on" : "off"}`);
                    }}
                  />
                  {r.enabled ? "On" : "Off"}
                </label>
              </div>
              <p className="text-fg-muted text-sm">{describe(r, p)}</p>
              <div className="flex flex-wrap items-center gap-1">
                <Button size="sm" variant="ghost" onClick={() => setEditing(r)}>
                  Edit
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={pending}
                  onClick={() => {
                    if (!confirm(`Delete “${r.name}”?`)) return;
                    save(() => deleteRuleAction(r.id), `Deleted ${r.name}`);
                  }}
                >
                  <Trash2 /> Delete
                </Button>
                {r.runs.length > 0 && (
                  <details className="group w-full text-xs">
                    <summary className="text-fg-muted hover:text-fg inline-flex cursor-pointer list-none items-center gap-1">
                      <ChevronRight
                        className="size-3.5 transition-transform group-open:rotate-90"
                        aria-hidden
                      />
                      Recent runs
                    </summary>
                    <ul className="mt-2 space-y-1">
                      {r.runs.map((x) => (
                        <li key={x.id} className="flex flex-wrap gap-x-3">
                          <span className="text-fg-subtle">{when.format(new Date(x.at))}</span>
                          <span
                            className={cn(
                              x.state === "DONE" && "text-success",
                              (x.state === "FAILED" || x.state === "LOOP_STOPPED") && "text-danger",
                              x.state === "RATE_LIMITED" && "text-warning",
                              x.state === "NO_MATCH" && "text-fg-subtle",
                            )}
                          >
                            {
                              {
                                DONE: "Done",
                                NO_MATCH: "Conditions not met",
                                FAILED: "Didn’t run",
                                LOOP_STOPPED: "Stopped a loop",
                                RATE_LIMITED: "Skipped: too many runs",
                              }[x.state]
                            }
                          </span>
                          {x.detail && <span className="text-fg-muted">{x.detail}</span>}
                          {x.taskId && (
                            <a
                              href={`/tasks/${x.taskId}`}
                              className="text-accent-text underline underline-offset-2"
                            >
                              Task
                            </a>
                          )}
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {editing && (
        <RuleEditor
          key={editing === "new" ? "new" : editing.id}
          {...p}
          rule={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
        />
      )}
    </section>
  );
}

const COND_FIELDS = [
  ["priority", "Priority"],
  ["status", "Status"],
  ["project", "Project"],
  ["assignee", "Assignee"],
  ["label", "Label"],
  ["title", "Title"],
] as const;
const ACTIONS = [
  ["set_status", "Move to status"],
  ["set_priority", "Set priority"],
  ["add_assignee", "Assign someone"],
  ["add_label", "Add a label"],
  ["set_due_in_days", "Set due date"],
  ["comment", "Post a comment"],
] as const;

type Draft = Record<string, string>;
const condDefault = (field: string, p: Props): Draft =>
  ({
    priority: { field, op: "is", value: "URGENT" },
    status: { field, op: "is", value: p.statuses[0]?.id ?? "" },
    project: { field, op: "is", value: p.projects[0]?.id ?? "" },
    assignee: { field, op: "includes", value: p.people[0]?.id ?? "" },
    label: { field, op: "includes", value: "" },
    title: { field, op: "contains", value: "" },
  })[field] ?? { field };
const actDefault = (type: string, p: Props): Draft =>
  ({
    set_status: { type, statusId: p.statuses[0]?.id ?? "" },
    set_priority: { type, priority: "HIGH" },
    add_assignee: { type, userId: p.people[0]?.id ?? "" },
    add_label: { type, label: "" },
    set_due_in_days: { type, days: "3" },
    comment: { type, text: "" },
  })[type] ?? { type };

function OptionSelect({
  value,
  onChange,
  options,
  label,
}: {
  value: string;
  onChange: (v: string) => void;
  options: { id: string; name: string }[];
  label: string;
}) {
  return (
    <select
      className={sel}
      value={value}
      aria-label={label}
      onChange={(e) => onChange(e.currentTarget.value)}
    >
      {options.map((o) => (
        <option key={o.id} value={o.id}>
          {o.name}
        </option>
      ))}
    </select>
  );
}

const PRIORITY_OPTS = Object.entries(PRIORITY).map(([id, name]) => ({ id, name }));

function RuleEditor(p: Props & { rule: Rule | null; onClose: () => void }) {
  const router = useRouter();
  const [name, setName] = useState(p.rule?.name ?? "");
  const [trigger, setTrigger] = useState(p.rule?.trigger ?? "task.created");
  const [conds, setConds] = useState<Draft[]>(
    (p.rule?.conditions as unknown as Draft[] | undefined) ?? [],
  );
  const [acts, setActs] = useState<Draft[]>(
    (p.rule?.actions as unknown as Draft[] | undefined)?.map((a) =>
      "days" in a ? { ...a, days: String(a.days) } : a,
    ) ?? [actDefault("add_label", p)],
  );
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const setC = (i: number, d: Draft) =>
    setConds((cs) => cs.map((c, j) => (j === i ? { ...c, ...d } : c)));
  const setA = (i: number, d: Draft) =>
    setActs((as) => as.map((a, j) => (j === i ? { ...a, ...d } : a)));

  const submit = () =>
    start(async () => {
      setError(null);
      const input = {
        name,
        trigger,
        conditions: conds,
        actions: acts.map((a) =>
          a.type === "set_due_in_days" ? { ...a, days: Number(a.days) } : a,
        ),
      };
      const r = p.rule
        ? await updateRuleAction(p.rule.id, input)
        : await createRuleAction(p.workspaceId, input);
      if (!r.ok) return setError(r.error);
      toast(p.rule ? "Rule saved" : "Rule created");
      router.refresh();
      p.onClose();
    });

  return (
    <Modal
      open
      onOpenChange={(o) => !o && p.onClose()}
      title={p.rule ? "Edit rule" : "New rule"}
      description={
        p.rule
          ? `Saving makes you its owner: it will act as you from now on (it acts as ${p.rule.owner} today).`
          : "The rule will act as you."
      }
      className="sm:max-w-2xl"
    >
      <form
        className="grid gap-5"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <label className="grid gap-1 text-sm">
          <span className="font-medium">Name</span>
          <Input
            value={name}
            onChange={(e) => setName(e.currentTarget.value)}
            required
            maxLength={80}
            placeholder="e.g. Urgent work goes to the lead"
          />
        </label>
        <label className="grid gap-1 text-sm">
          <span className="font-medium">When</span>
          <select
            className={sel}
            value={trigger}
            onChange={(e) => setTrigger(e.currentTarget.value)}
          >
            {p.events.map((e) => (
              <option key={e.key} value={e.key}>
                {e.label}
              </option>
            ))}
          </select>
        </label>

        <fieldset className="grid gap-2 text-sm">
          <legend className="mb-1 font-medium">If all of these are true</legend>
          {conds.length === 0 && <p className="text-fg-subtle text-xs">Always (no conditions).</p>}
          {conds.map((c, i) => (
            <div key={i} className="flex flex-wrap items-center gap-2">
              <select
                className={sel}
                aria-label="Field"
                value={c.field}
                onChange={(e) =>
                  setConds((cs) =>
                    cs.map((x, j) => (j === i ? condDefault(e.currentTarget.value, p) : x)),
                  )
                }
              >
                {COND_FIELDS.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
              <select
                className={sel}
                aria-label="Test"
                value={c.op}
                onChange={(e) => setC(i, { op: e.currentTarget.value })}
              >
                {(c.field === "assignee"
                  ? [
                      ["includes", "includes"],
                      ["excludes", "doesn’t include"],
                      ["is_empty", "is nobody"],
                    ]
                  : c.field === "label"
                    ? [
                        ["includes", "includes"],
                        ["excludes", "doesn’t include"],
                      ]
                    : c.field === "title"
                      ? [["contains", "contains"]]
                      : [
                          ["is", "is"],
                          ["is_not", "isn’t"],
                        ]
                ).map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
              {c.field === "priority" && (
                <OptionSelect
                  label="Priority"
                  value={c.value!}
                  onChange={(v) => setC(i, { value: v })}
                  options={PRIORITY_OPTS}
                />
              )}
              {c.field === "status" && (
                <OptionSelect
                  label="Status"
                  value={c.value!}
                  onChange={(v) => setC(i, { value: v })}
                  options={p.statuses}
                />
              )}
              {c.field === "project" && (
                <OptionSelect
                  label="Project"
                  value={c.value!}
                  onChange={(v) => setC(i, { value: v })}
                  options={p.projects}
                />
              )}
              {c.field === "assignee" && c.op !== "is_empty" && (
                <OptionSelect
                  label="Person"
                  value={c.value!}
                  onChange={(v) => setC(i, { value: v })}
                  options={p.people}
                />
              )}
              {(c.field === "label" || c.field === "title") && (
                <Input
                  className="w-48"
                  aria-label="Text"
                  value={c.value ?? ""}
                  onChange={(e) => setC(i, { value: e.currentTarget.value })}
                />
              )}
              <Button
                type="button"
                size="sm"
                variant="ghost"
                aria-label="Remove condition"
                onClick={() => setConds((cs) => cs.filter((_, j) => j !== i))}
              >
                <X />
              </Button>
            </div>
          ))}
          <div>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={conds.length >= 10}
              onClick={() => setConds((cs) => [...cs, condDefault("priority", p)])}
            >
              <Plus /> Condition
            </Button>
          </div>
        </fieldset>

        <fieldset className="grid gap-2 text-sm">
          <legend className="mb-1 font-medium">Then</legend>
          {acts.map((a, i) => (
            <div key={i} className="flex flex-wrap items-center gap-2">
              <select
                className={sel}
                aria-label="Action"
                value={a.type}
                onChange={(e) =>
                  setActs((as) =>
                    as.map((x, j) => (j === i ? actDefault(e.currentTarget.value, p) : x)),
                  )
                }
              >
                {ACTIONS.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
              {a.type === "set_status" && (
                <OptionSelect
                  label="Status"
                  value={a.statusId!}
                  onChange={(v) => setA(i, { statusId: v })}
                  options={p.statuses}
                />
              )}
              {a.type === "set_priority" && (
                <OptionSelect
                  label="Priority"
                  value={a.priority!}
                  onChange={(v) => setA(i, { priority: v })}
                  options={PRIORITY_OPTS}
                />
              )}
              {a.type === "add_assignee" && (
                <OptionSelect
                  label="Person"
                  value={a.userId!}
                  onChange={(v) => setA(i, { userId: v })}
                  options={p.people}
                />
              )}
              {a.type === "add_label" && (
                <Input
                  className="w-48"
                  aria-label="Label"
                  value={a.label ?? ""}
                  onChange={(e) => setA(i, { label: e.currentTarget.value })}
                />
              )}
              {a.type === "set_due_in_days" && (
                <span className="flex items-center gap-2">
                  <Input
                    className="w-20"
                    type="number"
                    min={0}
                    max={365}
                    aria-label="Days from now"
                    value={a.days ?? "0"}
                    onChange={(e) => setA(i, { days: e.currentTarget.value })}
                  />
                  <span className="text-fg-muted">days from now</span>
                </span>
              )}
              {a.type === "comment" && (
                <Input
                  className="min-w-56 flex-1"
                  aria-label="Comment"
                  value={a.text ?? ""}
                  onChange={(e) => setA(i, { text: e.currentTarget.value })}
                />
              )}
              <Button
                type="button"
                size="sm"
                variant="ghost"
                aria-label="Remove action"
                disabled={acts.length === 1}
                onClick={() => setActs((as) => as.filter((_, j) => j !== i))}
              >
                <X />
              </Button>
            </div>
          ))}
          <div>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={acts.length >= 5}
              onClick={() => setActs((as) => [...as, actDefault("add_label", p)])}
            >
              <Plus /> Action
            </Button>
          </div>
        </fieldset>

        {error && (
          <p role="alert" className="text-danger text-sm">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={p.onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={pending}>
            {pending ? "Saving…" : p.rule ? "Save rule" : "Create rule"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

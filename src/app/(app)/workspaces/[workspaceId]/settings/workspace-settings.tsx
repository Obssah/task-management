"use client";

import { Plug, Plus, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "@/lib/toast";
import {
  addCustomFieldAction,
  addStatusAction,
  archiveCustomFieldAction,
  renameStatusAction,
  setMoveAllowedAction,
  updateWorkflowSettingsAction,
} from "@/app/actions/tasks";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/misc";
import { StatusIcon } from "@/components/ui/status";
import { InlineText } from "@/components/tasks/detail/controls";
import type { StatusOption, Workflow } from "@/lib/types";

const CATEGORY_LABEL: Record<StatusOption["category"], string> = {
  NOT_STARTED: "Not started",
  ACTIVE: "Active",
  REVIEW: "Review",
  PAUSED: "Paused",
  DONE: "Done",
  CANCELLED: "Cancelled",
};
const FIELD_TYPES = [
  ["TEXT", "Text"],
  ["NUMBER", "Number"],
  ["SELECT", "Single choice"],
  ["MULTI_SELECT", "Multiple choice"],
  ["DATE", "Date"],
  ["PERSON", "Person"],
  ["URL", "Link"],
  ["CHECKBOX", "Checkbox"],
] as const;
const sel = "h-8 rounded-md border border-border-strong bg-bg-elevated px-2 text-sm text-fg";

export function WorkspaceSettings({
  workspace,
  workflow,
  fields,
}: {
  workspace: {
    id: string;
    name: string;
    reviewRequired: boolean;
    approverMode: string;
    maxSubtaskDepth: number;
  };
  workflow: Workflow;
  fields: { id: string; name: string; type: string; options: { id: string; label: string }[] }[];
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [fieldType, setFieldType] = useState("TEXT");
  const run = (p: Promise<{ ok: boolean; error?: string }>, success: string) =>
    start(async () => {
      const r = await p;
      if (r.ok) {
        toast(success);
        router.refresh();
      } else toast.error(r.error ?? "That didn’t work.");
    });
  const allowed = (from: string, to: string) => (workflow.moves[from] ?? []).includes(to);

  return (
    <div>
      <PageHeader
        title={`${workspace.name} settings`}
        actions={
          <Link
            href={`/workspaces/${workspace.id}/settings/integrations`}
            className="text-fg-muted hover:text-fg inline-flex items-center gap-1.5 text-sm"
          >
            <Plug className="size-4" aria-hidden /> Integrations and automations
          </Link>
        }
      />
      <div className="max-w-5xl space-y-10 px-4 py-6 sm:px-6">
        <section aria-labelledby="flow-h" className="space-y-3">
          <h2 id="flow-h" className="text-base font-semibold">
            Review and approval
          </h2>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              defaultChecked={workspace.reviewRequired}
              disabled={pending}
              onChange={(e) =>
                run(
                  updateWorkflowSettingsAction(workspace.id, { reviewRequired: e.target.checked }),
                  "Saved",
                )
              }
            />
            Tasks must go through review before they’re done
          </label>
          <label className="flex flex-wrap items-center gap-2 text-sm">
            Who approves completion
            <select
              className={sel}
              defaultValue={workspace.approverMode}
              disabled={pending}
              onChange={(e) =>
                run(
                  updateWorkflowSettingsAction(workspace.id, { approverMode: e.target.value }),
                  "Saved",
                )
              }
            >
              <option value="REPORTER">The reporter</option>
              <option value="MANAGER">A workspace manager</option>
              <option value="EITHER">The reporter or a workspace manager</option>
            </select>
          </label>
          <p className="text-fg-subtle text-xs">
            Nobody approves their own work, whatever their role.
          </p>
          <label className="flex flex-wrap items-center gap-2 text-sm">
            Subtasks can be nested
            <select
              className={sel}
              defaultValue={workspace.maxSubtaskDepth}
              disabled={pending}
              onChange={(e) =>
                run(
                  updateWorkflowSettingsAction(workspace.id, {
                    maxSubtaskDepth: Number(e.target.value),
                  }),
                  "Saved",
                )
              }
            >
              {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
                <option key={n} value={n}>
                  {n} level{n === 1 ? "" : "s"} deep
                </option>
              ))}
            </select>
          </label>
        </section>

        <section aria-labelledby="statuses-h" className="space-y-3">
          <div>
            <h2 id="statuses-h" className="text-base font-semibold">
              Statuses
            </h2>
            <p className="text-fg-muted text-sm">
              Rename statuses or add new ones inside a category. Categories are fixed, so reports
              and rules keep working.
            </p>
          </div>
          <ul className="divide-border border-border divide-y rounded-md border">
            {workflow.statuses.map((s) => (
              <li key={s.id} className="flex items-center gap-3 px-3 py-1.5">
                <StatusIcon status={s.name} category={s.category} />
                <div className="min-w-0 flex-1">
                  <InlineText
                    label={`Rename ${s.name}`}
                    value={s.name}
                    onSave={(v) =>
                      v && run(renameStatusAction(workspace.id, s.id, v), `Renamed to ${v}`)
                    }
                  />
                </div>
                <span className="text-fg-subtle text-xs">{CATEGORY_LABEL[s.category]}</span>
              </li>
            ))}
          </ul>
          <form
            className="flex flex-wrap items-end gap-2"
            action={(f) =>
              run(
                addStatusAction(workspace.id, String(f.get("name")), String(f.get("category"))),
                "Status added",
              )
            }
          >
            <label className="grid gap-1 text-sm">
              <span className="font-medium">New status</span>
              <Input name="name" required maxLength={40} placeholder="e.g. QA" className="w-48" />
            </label>
            <label className="grid gap-1 text-sm">
              <span className="font-medium">Category</span>
              <select name="category" className={sel} defaultValue="ACTIVE">
                {Object.entries(CATEGORY_LABEL).map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
            </label>
            <Button type="submit" disabled={pending}>
              <Plus /> Add
            </Button>
          </form>
        </section>

        <section aria-labelledby="moves-h" className="space-y-3">
          <div>
            <h2 id="moves-h" className="text-base font-semibold">
              Allowed moves
            </h2>
            <p className="text-fg-muted text-sm">
              Tick where a task may move from (row) to (column). Paused statuses always allow a
              return to where the task came from.
            </p>
          </div>
          <div
            tabIndex={0}
            role="region"
            aria-label="Allowed moves"
            className="border-border overflow-x-auto rounded-md border"
          >
            <table className="text-sm">
              <thead>
                <tr>
                  <th
                    scope="col"
                    className="bg-bg text-fg-subtle sticky left-0 px-3 py-2 text-left text-xs font-medium"
                  >
                    From ↓ / To →
                  </th>
                  {workflow.statuses.map((s) => (
                    <th
                      key={s.id}
                      scope="col"
                      className="text-fg-subtle px-2 py-2 text-xs font-medium whitespace-nowrap"
                    >
                      {s.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {workflow.statuses.map((from) => (
                  <tr key={from.id} className="border-border border-t">
                    <th
                      scope="row"
                      className="bg-bg sticky left-0 px-3 py-1.5 text-left font-normal whitespace-nowrap"
                    >
                      {from.name}
                    </th>
                    {workflow.statuses.map((to) => (
                      <td key={to.id} className="px-2 py-1.5 text-center">
                        {from.id === to.id ? (
                          <span className="text-fg-subtle" aria-hidden>
                            ·
                          </span>
                        ) : (
                          <input
                            type="checkbox"
                            aria-label={`Allow ${from.name} to ${to.name}`}
                            checked={allowed(from.id, to.id)}
                            disabled={pending}
                            onChange={(e) =>
                              run(
                                setMoveAllowedAction(
                                  workspace.id,
                                  from.id,
                                  to.id,
                                  e.target.checked,
                                ),
                                e.target.checked
                                  ? `${from.name} → ${to.name} allowed`
                                  : `${from.name} → ${to.name} removed`,
                              )
                            }
                          />
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section aria-labelledby="fields-h" className="space-y-3">
          <div>
            <h2 id="fields-h" className="text-base font-semibold">
              Custom fields
            </h2>
            <p className="text-fg-muted text-sm">Extra fields on every task in this workspace.</p>
          </div>
          <ul className="divide-border border-border divide-y rounded-md border">
            {fields.length === 0 && (
              <li className="text-fg-muted px-3 py-3 text-sm">No custom fields yet.</li>
            )}
            {fields.map((f) => (
              <li key={f.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                <span className="flex-1">{f.name}</span>
                <span className="text-fg-subtle text-xs">
                  {FIELD_TYPES.find(([v]) => v === f.type)?.[1]}
                  {f.options.length ? `: ${f.options.map((o) => o.label).join(", ")}` : ""}
                </span>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={`Remove field ${f.name}`}
                  disabled={pending}
                  onClick={() =>
                    run(archiveCustomFieldAction(workspace.id, f.id), `${f.name} removed`)
                  }
                >
                  <X />
                </Button>
              </li>
            ))}
          </ul>
          <form
            className="flex flex-wrap items-end gap-2"
            action={(f) =>
              run(
                addCustomFieldAction(
                  workspace.id,
                  String(f.get("name")),
                  fieldType,
                  String(f.get("options") ?? "").split(","),
                ),
                "Field added",
              )
            }
          >
            <label className="grid gap-1 text-sm">
              <span className="font-medium">Field name</span>
              <Input name="name" required maxLength={40} className="w-48" />
            </label>
            <label className="grid gap-1 text-sm">
              <span className="font-medium">Type</span>
              <select
                className={sel}
                value={fieldType}
                onChange={(e) => setFieldType(e.target.value)}
              >
                {FIELD_TYPES.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
            </label>
            {(fieldType === "SELECT" || fieldType === "MULTI_SELECT") && (
              <label className="grid gap-1 text-sm">
                <span className="font-medium">Options, comma-separated</span>
                <Input
                  name="options"
                  required
                  placeholder="Small, Medium, Large"
                  className="w-64"
                />
              </label>
            )}
            <Button type="submit" disabled={pending}>
              <Plus /> Add field
            </Button>
          </form>
        </section>
      </div>
    </div>
  );
}

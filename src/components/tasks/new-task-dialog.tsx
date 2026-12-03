"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { toast } from "@/lib/toast";
import {
  createFromTemplateAction,
  createTaskAction,
  listTemplatesAction,
} from "@/app/actions/tasks";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import type { Person, StatusOption } from "@/lib/types";

const sel = "h-8 w-full rounded-md border border-border-strong bg-bg-elevated px-2 text-sm text-fg";

export function NewTaskDialog({
  open,
  onOpenChange,
  projectId,
  workspaceId,
  statuses,
  members,
  hrefFor,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  projectId: string;
  workspaceId: string;
  statuses: StatusOption[];
  members: Person[];
  hrefFor: (id: string) => string;
}) {
  const router = useRouter();
  const [templates, setTemplates] = useState<{ id: string; name: string }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const starts = statuses.filter((s) => s.category === "NOT_STARTED" || s.category === "ACTIVE");

  useEffect(() => {
    if (open) void listTemplatesAction(workspaceId, "TASK").then(setTemplates);
  }, [open, workspaceId]);

  return (
    <Modal open={open} onOpenChange={(o) => (onOpenChange(o), setError(null))} title="New task">
      <form
        className="grid gap-3"
        action={async (f) => {
          setBusy(true);
          setError(null);
          const template = String(f.get("template") ?? "");
          const r = template
            ? await createFromTemplateAction(template, projectId)
            : await createTaskAction({
                projectId,
                title: String(f.get("title")),
                statusId: String(f.get("status") || "") || null,
                priority: String(f.get("priority")),
                assigneeIds: f.get("assignee") ? [String(f.get("assignee"))] : [],
                due: String(f.get("due") || "") || null,
              });
          setBusy(false);
          if (!r.ok) return setError(r.error);
          onOpenChange(false);
          toast("Task created");
          router.push(hrefFor(r.id), { scroll: false });
          router.refresh();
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
        {templates.length > 0 && (
          <label className="grid gap-1">
            <span className="text-sm font-medium">Start from</span>
            <select name="template" defaultValue="" className={sel}>
              <option value="">Blank task</option>
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  Template: {t.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="grid gap-1">
          <span className="text-sm font-medium">Title</span>
          <Input
            name="title"
            required={templates.length === 0}
            maxLength={500}
            autoFocus
            placeholder="What needs doing?"
          />
        </label>
        <div className="grid grid-cols-2 gap-2">
          <label className="grid gap-1">
            <span className="text-sm font-medium">Status</span>
            <select
              name="status"
              defaultValue={starts.find((s) => s.name === "To do")?.id ?? starts[0]?.id}
              className={sel}
            >
              {starts.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1">
            <span className="text-sm font-medium">Priority</span>
            <select name="priority" defaultValue="MEDIUM" className={sel}>
              <option value="URGENT">Urgent</option>
              <option value="HIGH">High</option>
              <option value="MEDIUM">Medium</option>
              <option value="LOW">Low</option>
            </select>
          </label>
          <label className="grid gap-1">
            <span className="text-sm font-medium">Assignee</span>
            <select name="assignee" defaultValue="" className={sel}>
              <option value="">Unassigned</option>
              {members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1">
            <span className="text-sm font-medium">Due</span>
            <Input name="due" type="date" />
          </label>
        </div>
        <div className="flex justify-end gap-2 pt-1">
          <Button onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={busy}>
            {busy ? "Creating…" : "Create task"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

"use client";

import { ShieldCheck } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { toast } from "@/lib/toast";
import { moveTargetsAction, moveTaskToProjectAction } from "@/app/actions/tasks";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/dialog";
import type { MovePlan } from "@/server/tasks/move";

type Target = Awaited<ReturnType<typeof moveTargetsAction>>[number];

/** §3.5: choose a project, see exactly what changes, then confirm. */
export function MoveDialog({
  open,
  onOpenChange,
  taskId,
  currentProjectId,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  taskId: string;
  currentProjectId: string;
}) {
  const router = useRouter();
  const [targets, setTargets] = useState<Target[]>([]);
  const [targetId, setTargetId] = useState("");
  const [plan, setPlan] = useState<MovePlan | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    void moveTargetsAction().then((t) => setTargets(t.filter((x) => x.id !== currentProjectId)));
  }, [open, currentProjectId]);

  const reset = () => {
    setTargetId("");
    setPlan(null);
    setError(null);
  };

  const preview = async (id: string) => {
    setTargetId(id);
    setPlan(null);
    setError(null);
    if (!id) return;
    setBusy(true);
    const r = await moveTaskToProjectAction(taskId, id, false);
    setBusy(false);
    if (r.ok) setPlan(r.plan);
    else setError(r.error);
  };

  const changes = plan
    ? [
        plan.tasksMoving > 1 &&
          `${plan.tasksMoving - 1} subtask${plan.tasksMoving === 2 ? "" : "s"} move with it.`,
        ...plan.statusChanges.map((c) => `Status “${c.from}” becomes “${c.to}”.`),
        plan.removedAssignees.length > 0 &&
          `Removed as assignee (not a member there): ${plan.removedAssignees.map((a) => a.name).join(", ")}.`,
        plan.droppedFields.length > 0 &&
          `These field values are lost (no matching field there): ${plan.droppedFields.join(", ")}.`,
        plan.droppedLinks.length > 0 &&
          `These links are removed (they would cross a restricted workspace): ${plan.droppedLinks.join(", ")}.`,
        plan.intoRestricted &&
          "It moves into a restricted workspace: people who aren’t members there lose sight of it.",
        "Running timers on it stop. Its task number changes.",
      ].filter((x): x is string => typeof x === "string")
    : [];

  return (
    <Modal
      open={open}
      onOpenChange={(o) => (onOpenChange(o), o || reset())}
      title="Move to another project"
      description="Pick a project to see what will change. Nothing moves until you confirm."
    >
      <div className="grid gap-3">
        <label className="grid gap-1">
          <span className="text-sm font-medium">Project</span>
          <select
            value={targetId}
            onChange={(e) => void preview(e.target.value)}
            className="border-border-strong bg-bg-elevated text-fg h-8 rounded-md border px-2 text-sm"
          >
            <option value="">Choose a project…</option>
            {targets.map((t) => (
              <option key={t.id} value={t.id}>
                {t.workspace} / {t.name} ({t.key}){t.restricted ? " · restricted" : ""}
              </option>
            ))}
          </select>
        </label>
        {busy && <p className="text-fg-subtle text-sm">Checking…</p>}
        {error && (
          <p
            role="alert"
            className="border-danger/30 bg-danger-subtle text-danger rounded-md border px-3 py-2 text-sm"
          >
            {error}
          </p>
        )}
        {plan && (
          <section
            aria-label="What will change"
            className="border-border rounded-md border p-3 text-sm"
          >
            <p className="mb-2 flex items-center gap-1.5 font-medium">
              {plan.intoRestricted && <ShieldCheck className="text-fg-muted size-4" aria-hidden />}
              {plan.taskKey} → {plan.targetProject.workspaceName} / {plan.targetProject.name}
            </p>
            <ul className="text-fg-muted list-disc space-y-1 pl-5">
              {changes.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
          </section>
        )}
        <div className="flex justify-end gap-2">
          <Button onClick={() => (onOpenChange(false), reset())}>Cancel</Button>
          <Button
            variant="primary"
            disabled={!plan || busy}
            onClick={async () => {
              setBusy(true);
              const r = await moveTaskToProjectAction(taskId, targetId, true);
              setBusy(false);
              if (!r.ok) return setError(r.error);
              onOpenChange(false);
              reset();
              toast(`Moved. It’s now ${r.newKey}.`);
              router.push(`/tasks/${taskId}`);
              router.refresh();
            }}
          >
            Move task
          </Button>
        </div>
      </div>
    </Modal>
  );
}

"use client";

import { useState, type ReactNode } from "react";
import { moveTaskAction, updateTaskAction } from "@/app/actions/tasks";
import { useStore, type ActionResult } from "@/components/app/store";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/dialog";
import type { StatusOption, TaskView } from "@/lib/types";

type Prompt =
  | {
      kind: "reason";
      title: string;
      description: string;
      label: string;
      task: TaskView;
      to: StatusOption;
    }
  | { kind: "override"; message: string; task: TaskView; to: StatusOption }
  | { kind: "overrun"; message: string; task: TaskView; to: StatusOption };

/** Does this move need a reason up front? Mirrors checkTransition (§4.2, §4.3). */
function reasonFor(
  task: TaskView,
  to: StatusOption,
): Omit<Extract<Prompt, { kind: "reason" }>, "kind" | "task" | "to"> | null {
  if (task.statusCategory === "DONE")
    return {
      title: "Reopen this task?",
      description: "It goes back to work and its cycle count goes up. Its time history is kept.",
      label: "Why is it being reopened?",
    };
  if (task.statusCategory === "CANCELLED")
    return {
      title: "Restore this task?",
      description: "It comes back into the workflow.",
      label: "Why is it coming back?",
    };
  if (to.name === "Blocked")
    return {
      title: "What’s blocking it?",
      description: "The reason is shown on the task and to its managers.",
      label: "What’s blocking it?",
    };
  return null;
}

/**
 * Move a task with the right prompts: reasons, a manager override for open dependencies,
 * and the overrun note when over estimate. Returns `move` and the dialog to render.
 */
export function useMove(opts: { isManager?: boolean } = {}): {
  move: (task: TaskView, to: StatusOption) => void;
  dialog: ReactNode;
} {
  const { mutate } = useStore();
  const [prompt, setPrompt] = useState<Prompt | null>(null);
  const [text, setText] = useState("");

  async function send(
    task: TaskView,
    to: StatusOption,
    extra: { reason?: string; override?: boolean } = {},
  ): Promise<ActionResult> {
    const r = await mutate(
      task.id,
      { status: to.name, statusId: to.id, statusCategory: to.category },
      (v) => moveTaskAction(task.id, v ?? task.version, to.id, extra),
      { version: task.version, label: "status", success: `${task.key} moved to ${to.name}` },
    );
    if (!r.ok && r.code === "RULE") {
      const rule = r.current?.rule;
      if (rule === "OPEN_DEPENDENCIES" && opts.isManager)
        setPrompt({ kind: "override", message: r.error, task, to });
      if (rule === "OVERRUN_REASON_REQUIRED")
        setPrompt({ kind: "overrun", message: r.error, task, to });
    }
    return r;
  }

  function move(task: TaskView, to: StatusOption) {
    const need = reasonFor(task, to);
    setText("");
    if (need) setPrompt({ kind: "reason", ...need, task, to });
    else void send(task, to);
  }

  async function confirm() {
    const p = prompt;
    if (!p || !text.trim()) return;
    setPrompt(null);
    if (p.kind === "reason") await send(p.task, p.to, { reason: text.trim() });
    if (p.kind === "override") await send(p.task, p.to, { reason: text.trim(), override: true });
    if (p.kind === "overrun") {
      const r = await updateTaskAction(p.task.id, p.task.version, { overrunReason: text.trim() });
      if (r.ok) await send({ ...p.task, version: r.version }, p.to);
    }
  }

  const title =
    prompt?.kind === "override"
      ? "Mark done anyway?"
      : prompt?.kind === "overrun"
        ? "Over estimate"
        : (prompt?.title ?? "");
  const description =
    prompt?.kind === "override"
      ? `${prompt.message} As a workspace manager you can override this. Your reason is recorded.`
      : prompt?.kind === "overrun"
        ? "This task has used more time than estimated. Say why before it moves on; the note stays on the task."
        : prompt?.kind === "reason"
          ? prompt.description
          : "";
  const label =
    prompt?.kind === "reason"
      ? prompt.label
      : prompt?.kind === "overrun"
        ? "Why did it take longer?"
        : "Reason for the override";

  const dialog = (
    <Modal
      open={!!prompt}
      onOpenChange={(o) => !o && setPrompt(null)}
      title={title}
      description={description}
    >
      <form
        className="grid gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void confirm();
        }}
      >
        <label className="grid gap-1">
          <span className="text-sm font-medium">{label}</span>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            required
            rows={3}
            maxLength={2000}
            autoFocus
            className="border-border-strong bg-bg-elevated text-fg w-full rounded-md border px-2.5 py-1.5 text-sm"
          />
        </label>
        <div className="flex justify-end gap-2">
          <Button onClick={() => setPrompt(null)}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={!text.trim()}>
            {prompt?.kind === "override" ? "Override and continue" : "Continue"}
          </Button>
        </div>
      </form>
    </Modal>
  );
  return { move, dialog };
}

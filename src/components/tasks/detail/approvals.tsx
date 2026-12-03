"use client";

/** Approvals on the task panel and in Needs attention (SPEC.md §7.4). */
import { Check, ShieldQuestion } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "@/lib/toast";
import { decideApprovalAction, taskApprovalsAction } from "@/app/actions/collab";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { formatDuration } from "@/lib/utils";
import type { ApprovalView } from "@/server/approvals";
import { useTaskData } from "./use-task-data";

export function describeApproval(a: ApprovalView): string {
  if (a.kind === "ESTIMATE_CHANGE") {
    const from = Number(a.payload.from ?? 0);
    const to = Number(a.payload.to ?? 0);
    return `Estimate ${from ? formatDuration(from * 60_000) : "none"} → ${formatDuration(to * 60_000)}`;
  }
  if (a.kind === "TASK_COMPLETION") return "Move to Done";
  return a.label;
}

export function ApprovalDecision({
  approval,
  onDone,
  compact,
}: {
  approval: ApprovalView;
  onDone: () => void;
  compact?: boolean;
}) {
  const router = useRouter();
  const [declining, setDeclining] = useState(false);
  const [busy, setBusy] = useState(false);
  const decide = async (approve: boolean, comment: string) => {
    setBusy(true);
    const r = await decideApprovalAction(approval.id, approve, comment).catch(() => null);
    setBusy(false);
    if (!r?.ok) {
      toast.error((r && !r.ok && r.error) || "Couldn’t record your decision.");
      return;
    }
    toast(approve ? "Approved" : "Declined");
    setDeclining(false);
    onDone();
    router.refresh();
  };
  return (
    <>
      <div className="flex shrink-0 gap-2">
        <Button size="sm" disabled={busy} onClick={() => setDeclining(true)}>
          {compact ? "Decline" : "Request changes"}
        </Button>
        <Button size="sm" variant="primary" disabled={busy} onClick={() => void decide(true, "")}>
          <Check /> Approve
        </Button>
      </div>
      <Modal
        open={declining}
        onOpenChange={setDeclining}
        title="Request changes"
        description={`${approval.taskKey}: ${approval.requester} will see your comment.`}
      >
        <form
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void decide(false, String(new FormData(e.currentTarget).get("comment") ?? ""));
          }}
        >
          <label className="grid gap-1">
            <span className="text-sm font-medium">What needs to change</span>
            <Input
              name="comment"
              required
              placeholder="Be specific so it can be fixed in one pass"
            />
          </label>
          <div className="flex justify-end gap-2">
            <Button onClick={() => setDeclining(false)}>Cancel</Button>
            <Button type="submit" variant="primary" disabled={busy}>
              Send
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}

export function ApprovalBanner({ taskId }: { taskId: string }) {
  const [items, reload] = useTaskData(taskId, taskApprovalsAction, ["approval", "task"]);
  if (!items?.length) return null;
  return (
    <div className="mt-3 space-y-2">
      {items.map((a) => (
        <div
          key={a.id}
          role="status"
          data-testid="approval-banner"
          className="border-accent/30 bg-accent/5 flex flex-wrap items-center gap-3 rounded-md border px-3 py-2"
        >
          <ShieldQuestion className="text-accent-text size-4 shrink-0" aria-hidden />
          <div className="min-w-0 flex-1 text-sm">
            <p>
              <span className="font-medium">{a.requester}</span> asked to {a.label}
              {a.kind === "ESTIMATE_CHANGE" && `: ${describeApproval(a).replace("Estimate ", "")}`}
            </p>
            {a.note && <p className="text-fg-muted truncate">“{a.note}”</p>}
            {!a.canDecide && <p className="text-fg-subtle text-xs">Waiting for approval.</p>}
          </div>
          {a.canDecide && <ApprovalDecision approval={a} onDone={reload} />}
        </div>
      ))}
    </div>
  );
}

/**
 * Queue a notification (SPEC.md §8.1): written to the outbox in the caller's transaction, so
 * it exists exactly when the change it describes does. The worker re-checks permission at
 * send time, collapses repeats, and delivers to the inbox, open tabs, push and email.
 */
import type { Prisma } from "@prisma/client";
import type { TriggerKind } from "@/lib/domain/notifications";
import { runContext } from "../run-context";

export interface NotifyInput {
  orgId: string;
  kind: TriggerKind;
  recipients: readonly (string | null | undefined)[];
  /** Never notified about their own action. */
  actorId?: string | null;
  workspaceId?: string | null;
  taskId?: string | null;
  /** Comment notifications re-check comment visibility (§7.2) at send time and in the inbox. */
  commentId?: string | null;
  followUpRequestId?: string | null;
  approvalId?: string | null;
  title: string;
  body?: string;
  url: string;
  /** Skip the task/workspace re-check (only for notices about losing access). */
  noRecheck?: boolean;
}

export interface NotifyPayload extends Omit<NotifyInput, "recipients" | "orgId"> {
  recipients: string[];
}

export async function notify(tx: Prisma.TransactionClient, n: NotifyInput): Promise<void> {
  if (runContext()?.quiet) return;
  const recipients = [...new Set(n.recipients.filter((r): r is string => !!r && r !== n.actorId))];
  if (recipients.length === 0) return;
  const { orgId, ...rest } = n;
  const payload: NotifyPayload = { ...rest, recipients, body: (n.body ?? "").slice(0, 500) };
  await tx.outbox.create({
    data: { orgId, topic: "notify", payload: payload as unknown as Prisma.InputJsonValue },
  });
}

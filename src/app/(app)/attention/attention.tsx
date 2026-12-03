"use client";

/**
 * Needs attention (SPEC.md §7.5): what a manager should act on, across the workspaces they
 * manage and the people who report to them. Approvals are decided here without opening the
 * task.
 */
import {
  BellOff,
  CalendarX,
  CircleCheck,
  Gauge,
  Hourglass,
  OctagonAlert,
  ShieldQuestion,
  UserX,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "@/lib/toast";
import { createFollowUpAction } from "@/app/actions/collab";
import { Button } from "@/components/ui/button";
import { Avatar, EmptyState, PageHeader } from "@/components/ui/misc";
import { ApprovalDecision, describeApproval } from "@/components/tasks/detail/approvals";
import { initialsOf } from "@/lib/types";
import { cn, timeAgo } from "@/lib/utils";
import type { AttentionKind, AttentionPayload, AttentionTask } from "@/server/attention";

/** §7.5 groups, in the order a manager should act on them. */
const GROUPS: { kind: AttentionKind; title: string; icon: LucideIcon; tone: string }[] = [
  { kind: "overdue", title: "Overdue", icon: CalendarX, tone: "text-danger" },
  { kind: "blocked", title: "Blocked", icon: OctagonAlert, tone: "text-danger" },
  { kind: "missed-follow-up", title: "Missed follow-ups", icon: BellOff, tone: "text-warning" },
  { kind: "over-estimate", title: "Over estimate", icon: Gauge, tone: "text-warning" },
  { kind: "stale", title: "Stale", icon: Hourglass, tone: "text-fg-muted" },
  { kind: "reassign", title: "Needs reassignment", icon: UserX, tone: "text-fg-muted" },
];

function GroupHeading({
  id,
  icon: Icon,
  tone,
  title,
  count,
}: {
  id: string;
  icon: LucideIcon;
  tone: string;
  title: string;
  count: number;
}) {
  return (
    <h2
      id={id}
      className="border-border bg-bg-subtle text-fg-muted flex h-9 items-center gap-2 border-b px-4 text-xs font-medium sm:px-6"
    >
      <Icon className={cn("size-4", tone)} aria-hidden />
      {title}
      <span className="text-fg-subtle tabular">{count}</span>
    </h2>
  );
}

export function Attention({ data }: { data: AttentionPayload }) {
  const router = useRouter();
  const total = data.approvals.length + data.items.length;
  const refresh = () => router.refresh();

  return (
    <div>
      <PageHeader
        title="Needs attention"
        meta={
          data.isManager ? `${total} item${total === 1 ? "" : "s"} across your team` : undefined
        }
      />
      {total === 0 ? (
        <EmptyState
          icon={<CircleCheck />}
          title={
            data.isManager
              ? "Nothing needs your attention right now."
              : "This page lists what managers need to act on. Nothing here for you."
          }
        />
      ) : (
        <>
          {data.approvals.length > 0 && (
            <section aria-labelledby="att-approval">
              <GroupHeading
                id="att-approval"
                icon={ShieldQuestion}
                tone="text-accent-text"
                title="Waiting for your approval"
                count={data.approvals.length}
              />
              <ul className="divide-border border-border divide-y border-b">
                {data.approvals.map((a) => (
                  <li
                    key={a.id}
                    data-testid="attention-approval"
                    className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5 sm:px-6"
                  >
                    <Avatar
                      person={{ id: a.id, name: a.requester, initials: initialsOf(a.requester) }}
                    />
                    <div className="min-w-0 flex-1">
                      <Link
                        href={`/tasks/${a.taskId}`}
                        className="block truncate text-sm hover:underline"
                      >
                        <span className="text-fg-subtle tabular">{a.taskKey}</span> {a.taskTitle}
                      </Link>
                      <p className="text-fg-muted truncate text-xs">
                        {a.requester} · {describeApproval(a)} · {timeAgo(a.createdAt)}
                      </p>
                    </div>
                    {a.canDecide && <ApprovalDecision approval={a} onDone={refresh} />}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {GROUPS.map((g) => {
            const group = data.items.filter((i) => i.kind === g.kind);
            if (group.length === 0) return null;
            return (
              <section key={g.kind} aria-labelledby={`att-${g.kind}`}>
                <GroupHeading
                  id={`att-${g.kind}`}
                  icon={g.icon}
                  tone={g.tone}
                  title={g.title}
                  count={group.length}
                />
                <ul className="divide-border border-border divide-y border-b">
                  {group.map((item) => (
                    <Item key={item.id} item={item} onChanged={refresh} />
                  ))}
                </ul>
                {group.length >= data.perKind && (
                  <p className="text-fg-subtle border-border border-b px-4 py-2 text-xs sm:px-6">
                    Showing the {data.perKind} that have waited longest.
                  </p>
                )}
              </section>
            );
          })}
        </>
      )}
    </div>
  );
}

function Item({ item, onChanged }: { item: AttentionTask; onChanged: () => void }) {
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5 sm:px-6">
      {item.assignee ? (
        <Avatar person={{ ...item.assignee, initials: initialsOf(item.assignee.name) }} />
      ) : (
        <span
          className="border-border size-7 shrink-0 rounded-full border border-dashed"
          aria-hidden
        />
      )}
      <div className="min-w-0 flex-1">
        <Link href={`/tasks/${item.taskId}`} className="block truncate text-sm hover:underline">
          <span className="text-fg-subtle tabular">{item.key}</span> {item.title}
        </Link>
        <p className="text-fg-muted truncate text-xs">
          {item.assignee?.name ?? "Unassigned"} · {item.detail}
        </p>
      </div>
      <div className="flex shrink-0 gap-2">
        {item.kind === "missed-follow-up" && item.assignee ? (
          <Button
            size="sm"
            onClick={async () => {
              const r = await createFollowUpAction(item.taskId, {
                assigneeId: item.assignee!.id,
                onceAt: "now",
              }).catch(() => null);
              if (!r?.ok) return toast.error((r && !r.ok && r.error) || "Couldn’t ask. Try again.");
              toast(`Asked ${item.assignee!.name} again`);
              onChanged();
            }}
          >
            Ask again
          </Button>
        ) : (
          <Link
            href={`/tasks/${item.taskId}`}
            className="border-border-strong bg-bg-elevated hover:bg-bg-hover inline-flex h-7 items-center rounded-md border px-2 text-sm font-medium"
          >
            {item.kind === "reassign" ? "Reassign" : "Open"}
          </Link>
        )}
      </div>
    </li>
  );
}

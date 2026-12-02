"use client";

import {
  BellOff,
  CalendarX,
  Check,
  CircleCheck,
  Gauge,
  Hourglass,
  OctagonAlert,
  ShieldQuestion,
  UserX,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Avatar, EmptyState, PageHeader } from "@/components/ui/misc";
import { taskById, userById } from "@/lib/sample/data";
import { attention as initial, type AttentionItem, type AttentionKind } from "@/lib/sample/more";
import { cn } from "@/lib/utils";

/** §7.5 groups, in the order a manager should act on them. */
const GROUPS: { kind: AttentionKind; title: string; icon: LucideIcon; tone: string }[] = [
  {
    kind: "approval",
    title: "Waiting for your approval",
    icon: ShieldQuestion,
    tone: "text-accent-text",
  },
  { kind: "overdue", title: "Overdue", icon: CalendarX, tone: "text-danger" },
  { kind: "blocked", title: "Blocked", icon: OctagonAlert, tone: "text-danger" },
  { kind: "missed-follow-up", title: "Missed follow-ups", icon: BellOff, tone: "text-warning" },
  { kind: "over-estimate", title: "Over estimate", icon: Gauge, tone: "text-warning" },
  { kind: "stale", title: "Stale", icon: Hourglass, tone: "text-fg-muted" },
  { kind: "reassign", title: "Needs reassignment", icon: UserX, tone: "text-fg-muted" },
];

export function Attention() {
  const [items, setItems] = useState(initial);
  const [changes, setChanges] = useState<AttentionItem | null>(null);

  const resolve = (item: AttentionItem, message: string) => {
    setItems((xs) => xs.filter((x) => x.id !== item.id));
    toast(message, { action: { label: "Undo", onClick: () => setItems((xs) => [item, ...xs]) } });
  };

  return (
    <div>
      <PageHeader title="Needs attention" meta={`${items.length} items across your team`} />
      {items.length === 0 ? (
        <EmptyState icon={<CircleCheck />} title="Nothing needs your attention right now." />
      ) : (
        GROUPS.map((g) => {
          const group = items.filter((i) => i.kind === g.kind);
          if (group.length === 0) return null;
          const Icon = g.icon;
          return (
            <section key={g.kind} aria-labelledby={`att-${g.kind}`}>
              <h2
                id={`att-${g.kind}`}
                className="border-border bg-bg-subtle text-fg-muted flex h-9 items-center gap-2 border-b px-4 text-xs font-medium sm:px-6"
              >
                <Icon className={cn("size-4", g.tone)} aria-hidden />
                {g.title}
                <span className="text-fg-subtle tabular">{group.length}</span>
              </h2>
              <ul className="divide-border border-border divide-y border-b">
                {group.map((item) => {
                  const task = taskById(item.taskId);
                  const person = userById(item.personId);
                  return (
                    <li
                      key={item.id}
                      className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5 sm:px-6"
                    >
                      <Avatar userId={item.personId} />
                      <div className="min-w-0 flex-1">
                        <Link
                          href={`/tasks/${item.taskId}`}
                          className="block truncate text-sm hover:underline"
                        >
                          <span className="text-fg-subtle tabular">{task?.key}</span> {task?.title}
                        </Link>
                        <p className="text-fg-muted truncate text-xs">
                          {person?.name} · {item.detail}
                        </p>
                      </div>
                      <div className="flex shrink-0 gap-2">
                        {item.kind === "approval" ? (
                          <>
                            <Button size="sm" onClick={() => setChanges(item)}>
                              Request changes
                            </Button>
                            <Button
                              size="sm"
                              variant="primary"
                              onClick={() => resolve(item, "Approved")}
                            >
                              <Check /> Approve
                            </Button>
                          </>
                        ) : item.kind === "missed-follow-up" ? (
                          <Button
                            size="sm"
                            onClick={() => resolve(item, `Reminder sent to ${person?.name}`)}
                          >
                            Send reminder
                          </Button>
                        ) : item.kind === "reassign" ? (
                          <Button size="sm" onClick={() => resolve(item, "Reassigned")}>
                            Reassign
                          </Button>
                        ) : (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => resolve(item, "Marked as seen")}
                          >
                            Mark as seen
                          </Button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })
      )}

      <Modal
        open={!!changes}
        onOpenChange={(o) => !o && setChanges(null)}
        title="Request changes"
        description={`${taskById(changes?.taskId ?? "")?.key ?? ""} goes back to In progress with your comment.`}
      >
        <form
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (changes) resolve(changes, "Changes requested");
            setChanges(null);
          }}
        >
          <label className="grid gap-1">
            <span className="text-sm font-medium">What needs to change</span>
            <Input required placeholder="Be specific so it can be fixed in one pass" />
          </label>
          <div className="flex justify-end gap-2">
            <Button onClick={() => setChanges(null)}>Cancel</Button>
            <Button type="submit" variant="primary">
              Send
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

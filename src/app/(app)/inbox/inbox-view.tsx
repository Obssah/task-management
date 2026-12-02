"use client";

import {
  AtSign,
  BellRing,
  CheckCheck,
  Clock,
  Gauge,
  MessageSquare,
  ShieldQuestion,
  UserPlus,
} from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/misc";
import { notifications as initial, taskById } from "@/lib/sample/data";
import { cn } from "@/lib/utils";

const ICONS = {
  mention: AtSign,
  assignment: UserPlus,
  "follow-up": BellRing,
  approval: ShieldQuestion,
  estimate: Gauge,
  comment: MessageSquare,
} as const;

export function InboxView() {
  const [items, setItems] = useState(initial);
  const [followUp, setFollowUp] = useState(false);
  const unread = items.filter((n) => n.unread).length;

  return (
    <div>
      <PageHeader
        title="Inbox"
        meta={`${unread} unread`}
        actions={
          <>
            <Button size="sm" variant="ghost" onClick={() => setFollowUp(true)}>
              <BellRing /> Preview follow-up popup
            </Button>
            <Button
              size="sm"
              onClick={() => {
                setItems((xs) => xs.map((n) => ({ ...n, unread: false })));
                toast("All marked as read", {
                  action: { label: "Undo", onClick: () => setItems(initial) },
                });
              }}
            >
              <CheckCheck /> Mark all read
            </Button>
          </>
        }
      />
      <ul className="divide-border divide-y">
        {items.map((n) => {
          const Icon = ICONS[n.kind];
          const task = taskById(n.taskId);
          return (
            <li key={n.id}>
              <Link
                href={`/tasks/${n.taskId}`}
                onClick={() =>
                  setItems((xs) => xs.map((x) => (x.id === n.id ? { ...x, unread: false } : x)))
                }
                className={cn(
                  "hover:bg-bg-subtle flex items-start gap-3 px-4 py-3 sm:px-6",
                  n.unread && "bg-bg-subtle/60",
                )}
              >
                <span
                  className={cn(
                    "border-border mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md border",
                    n.priority === "URGENT" ? "text-danger" : "text-fg-muted",
                  )}
                >
                  <Icon className="size-4" aria-hidden />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2">
                    <span className={cn("text-sm", n.unread ? "font-medium" : "text-fg-muted")}>
                      {n.title}
                    </span>
                    {n.priority === "URGENT" && (
                      <span className="border-danger/30 text-danger rounded border px-1 text-[11px] font-medium">
                        Urgent
                      </span>
                    )}
                  </span>
                  <span className="text-fg-muted block truncate text-sm">{n.body}</span>
                  <span className="text-fg-subtle mt-0.5 block truncate text-xs">
                    {task?.key} · {task?.title}
                  </span>
                </span>
                <span className="text-fg-subtle flex shrink-0 items-center gap-2 text-xs">
                  <Clock className="size-3" aria-hidden />
                  {n.at}
                  {n.unread && (
                    <span className="bg-accent size-2 rounded-full" aria-label="Unread" />
                  )}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>

      {/* §7.3 / §8.2 action popup: follow-up reply. Mandatory, so not dismissible. */}
      <Dialog open={followUp} onOpenChange={setFollowUp}>
        <DialogContent
          dismissible={false}
          title="Hanna asked for an update"
          description="WEB-101 Design the task detail side panel"
        >
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              setFollowUp(false);
              toast("Update sent to Hanna");
            }}
          >
            <label className="block space-y-1">
              <span className="text-sm font-medium">Progress</span>
              <Input
                type="number"
                min={0}
                max={100}
                defaultValue={60}
                required
                aria-describedby="pct-hint"
              />
              <span id="pct-hint" className="text-fg-subtle text-xs">
                Percent complete, 0 to 100.
              </span>
            </label>
            <label className="block space-y-1">
              <span className="text-sm font-medium">Notes</span>
              <Input placeholder="What changed since the last update" required />
            </label>
            <label className="block space-y-1">
              <span className="text-sm font-medium">Blockers</span>
              <Input placeholder="Optional" />
            </label>
            <div className="flex justify-end pt-2">
              <Button type="submit" variant="primary">
                Send update
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

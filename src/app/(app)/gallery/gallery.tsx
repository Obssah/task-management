"use client";

import { CloudOff, FolderOpen, Lock, Plus, RotateCw, Trash2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Avatar,
  AvatarStack,
  EmptyState,
  Kbd,
  Label,
  PageHeader,
  Skeleton,
} from "@/components/ui/misc";
import { PriorityBadge, StatusBadge } from "@/components/ui/status";
import { TimeSummary } from "@/components/tasks/time-summary";
import { DEFAULT_STATUSES } from "@/lib/domain/workflow";
import { tasks } from "@/lib/sample/data";

const SWATCHES = [
  "bg",
  "bg-subtle",
  "bg-muted",
  "bg-elevated",
  "fg",
  "fg-muted",
  "fg-subtle",
  "border",
  "border-strong",
  "accent",
  "accent-subtle",
  "success",
  "success-subtle",
  "warning",
  "warning-subtle",
  "danger",
  "danger-subtle",
  "info",
  "info-subtle",
];

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-border border-b px-4 py-6 sm:px-6" aria-labelledby={`g-${title}`}>
      <h2 id={`g-${title}`} className="text-fg-muted mb-4 text-sm font-medium">
        {title}
      </h2>
      {children}
    </section>
  );
}

function Frame({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="border-border overflow-hidden rounded-md border">
      <p className="border-border bg-bg-subtle text-fg-subtle border-b px-3 py-1.5 text-xs">
        {label}
      </p>
      <div className="min-h-40">{children}</div>
    </div>
  );
}

export function Gallery() {
  const [idle, setIdle] = useState(false);
  return (
    <div>
      <PageHeader title="Component gallery" meta="Single reference for how things look" />

      <Section title="Colour tokens">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6">
          {SWATCHES.map((s) => (
            <div key={s} className="text-fg-muted flex items-center gap-2 text-xs">
              <span
                className="border-border size-8 shrink-0 rounded-md border"
                style={{ background: `var(--${s})` }}
              />
              --{s}
            </div>
          ))}
        </div>
      </Section>

      <Section title="Type scale">
        <div className="space-y-1">
          <p className="text-2xl font-semibold">Page title 24</p>
          <p className="text-xl font-semibold">Task title 20</p>
          <p className="text-lg font-semibold">Section 16</p>
          <p className="text-base">Body 14 — the default for a dense work tool.</p>
          <p className="text-fg-muted text-sm">Secondary 13</p>
          <p className="text-fg-subtle text-xs">Caption 12</p>
          <p className="tabular text-base">Tabular numerals 1:07:42 · 11h 08m · 100%</p>
        </div>
      </Section>

      <Section title="Buttons">
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="primary">
            <Plus /> Primary
          </Button>
          <Button>Secondary</Button>
          <Button variant="ghost">Ghost</Button>
          <Button variant="danger">
            <Trash2 /> Delete forever
          </Button>
          <Button disabled>Disabled</Button>
          <Button size="sm">Small</Button>
          <Button size="icon" variant="ghost" aria-label="Refresh">
            <RotateCw />
          </Button>
        </div>
      </Section>

      <Section title="Status and priority (icon + label, never colour alone)">
        <div className="flex flex-wrap gap-x-6 gap-y-2">
          {DEFAULT_STATUSES.map((s) => (
            <StatusBadge key={s.name} status={s.name} />
          ))}
        </div>
        <div className="mt-3 flex flex-wrap gap-x-6 gap-y-2">
          {(["URGENT", "HIGH", "MEDIUM", "LOW"] as const).map((p) => (
            <PriorityBadge key={p} priority={p} />
          ))}
        </div>
      </Section>

      <Section title="Inputs, labels, avatars, keys">
        <div className="grid max-w-md gap-3">
          <Input placeholder="Task title" aria-label="Task title" />
          <Input aria-invalid="true" defaultValue="Estimate: abc" aria-label="Estimate" />
          <p className="text-danger -mt-2 text-xs">
            Enter the estimate in hours and minutes, for example 2h 30m.
          </p>
          <div className="flex items-center gap-3">
            <Label>Design</Label>
            <Label>Security</Label>
            <Avatar userId="u-sara" />
            <AvatarStack ids={["u-abebe", "u-sara", "u-daniel", "u-hanna", "u-yonas"]} />
            <span className="flex gap-0.5">
              <Kbd>⌘</Kbd>
              <Kbd>K</Kbd>
            </span>
          </div>
        </div>
      </Section>

      <Section title="Time summary">
        <div className="grid max-w-3xl gap-6 sm:grid-cols-3">
          <TimeSummary task={tasks[1]!} />
          <TimeSummary task={tasks[0]!} />
          <TimeSummary task={tasks[2]!} />
        </div>
      </Section>

      <Section title="Popups (§8.2)">
        <div className="flex flex-wrap gap-2">
          <Button
            onClick={() =>
              toast("WEB-102 moved to In progress", {
                action: { label: "Undo", onClick: () => {} },
              })
            }
          >
            Toast with Undo
          </Button>
          <Button
            onClick={() =>
              toast("Daniel mentioned you", {
                description: "WEB-102 · “Can you check the column widths?”",
              })
            }
          >
            Notification toast
          </Button>
          <Button
            onClick={() =>
              toast.error("Couldn’t save the due date. Check your connection and try again.")
            }
          >
            Error toast
          </Button>
          <Button onClick={() => setIdle(true)}>“Still working?” popup</Button>
        </div>
        <Dialog open={idle} onOpenChange={setIdle}>
          <DialogContent
            dismissible={false}
            title="Still working on WEB-101?"
            description="Your timer has run for 2 hours. If you don’t answer within 10 minutes it pauses at 14:32."
          >
            <div className="flex justify-end gap-2">
              <Button
                onClick={() => {
                  setIdle(false);
                  toast("Timer paused at 14:32");
                }}
              >
                Pause timer
              </Button>
              <Button variant="primary" onClick={() => setIdle(false)} autoFocus>
                Keep going
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      </Section>

      <Section title="The five required screen states">
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          <Frame label="Loading">
            <div className="space-y-3 p-4">
              <Skeleton className="h-4 w-2/3" />
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-5/6" />
            </div>
          </Frame>
          <Frame label="Empty">
            <EmptyState
              icon={<FolderOpen />}
              title="No tasks in this project yet."
              action={
                <Button size="sm" variant="primary">
                  <Plus /> New task
                </Button>
              }
            />
          </Frame>
          <Frame label="Error">
            <EmptyState
              title="We couldn’t load these tasks. The server didn’t respond."
              action={
                <Button size="sm">
                  <RotateCw /> Retry
                </Button>
              }
            />
          </Frame>
          <Frame label="No access">
            <EmptyState
              icon={<Lock />}
              title="You don’t have access to this page. Ask a workspace manager to add you."
            />
          </Frame>
          <Frame label="Disconnected">
            <EmptyState
              icon={<CloudOff />}
              title="Connection lost. Reconnecting… Changes from the last minute are kept and saved when you’re back."
            />
          </Frame>
        </div>
      </Section>
    </div>
  );
}

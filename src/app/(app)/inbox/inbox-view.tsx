"use client";

/**
 * Inbox (SPEC.md §8.1): everything that was sent to you, newest first, with read state that
 * syncs across your devices, snooze, and filters. Items you can no longer see are dropped on
 * the server before they get here.
 */
import {
  AlarmClock,
  AtSign,
  BellRing,
  CheckCheck,
  Circle,
  CircleCheck,
  Gauge,
  Inbox,
  MessageSquare,
  Settings2,
  ShieldQuestion,
  Timer,
  UserPlus,
  UserX,
  FileDown,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { toast } from "@/lib/toast";
import { inboxAction, markAllReadAction, markReadAction, snoozeAction } from "@/app/actions/collab";
import { useLive } from "@/components/app/live";
import { PushControl } from "@/components/app/push";
import { Button } from "@/components/ui/button";
import { EmptyState, PageHeader } from "@/components/ui/misc";
import { cn, timeAgo } from "@/lib/utils";
import type { InboxItem } from "@/server/notifications/inbox";

type Filter = "all" | "unread" | "snoozed";

const ICONS: Record<string, LucideIcon> = {
  assignment: UserPlus,
  mention: AtSign,
  comment: MessageSquare,
  status: CircleCheck,
  due_soon: AlarmClock,
  overdue: AlarmClock,
  follow_up_due: BellRing,
  follow_up_missed: BellRing,
  follow_up_answered: BellRing,
  estimate_threshold: Gauge,
  approval_requested: ShieldQuestion,
  approval_decided: ShieldQuestion,
  timer_auto_paused: Timer,
  reassignment_needed: UserX,
  access_removed: UserX,
  report_ready: FileDown,
};

const SNOOZE = [
  ["1h", "1 hour"],
  ["tomorrow", "Tomorrow morning"],
  ["next_week", "Next week"],
] as const;

const PUSH_DISMISSED = "tm.push-prompt-dismissed";
const noop = () => () => {};
const readPushWanted = () => {
  try {
    return localStorage.getItem(PUSH_DISMISSED) !== "1";
  } catch {
    return true;
  }
};

export function InboxView({
  initial,
  initialUnread,
  vapidKey,
}: {
  initial: InboxItem[];
  initialUnread: number;
  vapidKey: string | null;
}) {
  const router = useRouter();
  const live = useLive();
  const [items, setItems] = useState(initial);
  const [unread, setUnread] = useState(initialUnread);
  const [filter, setFilter] = useState<Filter>("all");
  const [pushDismissed, setPushDismissed] = useState(false);
  const pushPromptWanted = useSyncExternalStore(noop, readPushWanted, () => false);
  const showPush = pushPromptWanted && !pushDismissed;
  const first = useRef(true);

  const load = useCallback((f: Filter) => {
    inboxAction(f)
      .then((r) => {
        setItems(r.items);
        setUnread(r.unread);
      })
      .catch(() => {});
  }, []);

  // New notifications or read changes elsewhere: refresh the list.
  const liveUnread = live?.unread;
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    load(filter);
  }, [liveUnread, filter, load]);

  const changed = () => live?.readChanged();
  const setRead = async (ids: string[], read: boolean) => {
    setItems((xs) => xs.map((x) => (ids.includes(x.id) ? { ...x, unread: !read } : x)));
    setUnread((u) => Math.max(0, u + (read ? -ids.length : ids.length)));
    await markReadAction(ids, read).catch(() => toast.error("Couldn’t update. Try again."));
    changed();
  };

  return (
    <div>
      <PageHeader
        title="Inbox"
        meta={`${unread} unread`}
        actions={
          <>
            <Link
              href="/settings/notifications"
              aria-label="Notification settings"
              title="Notification settings"
              className="text-fg-muted hover:bg-bg-hover hover:text-fg inline-flex size-7 items-center justify-center rounded-md"
            >
              <Settings2 className="size-4" />
            </Link>
            <Button
              size="sm"
              disabled={unread === 0}
              onClick={async () => {
                const ids = await markAllReadAction().catch(() => null);
                if (!ids) return toast.error("Couldn’t update. Try again.");
                setItems((xs) => xs.map((x) => ({ ...x, unread: false })));
                setUnread(0);
                changed();
                toast("All marked as read", {
                  action: {
                    label: "Undo",
                    onClick: () => {
                      void markReadAction(ids, false).then(() => {
                        load(filter);
                        changed();
                      });
                    },
                  },
                });
              }}
            >
              <CheckCheck /> Mark all read
            </Button>
          </>
        }
      />
      <div
        className="border-border flex items-center gap-1 border-b px-4 py-1.5 sm:px-6"
        role="group"
        aria-label="Filter"
      >
        {(
          [
            ["all", "All"],
            ["unread", "Unread"],
            ["snoozed", "Snoozed"],
          ] as const
        ).map(([f, l]) => (
          <button
            key={f}
            type="button"
            aria-pressed={filter === f}
            onClick={() => {
              setFilter(f);
              load(f);
            }}
            className="text-fg-muted hover:bg-bg-hover aria-pressed:bg-bg-hover aria-pressed:text-fg h-7 rounded-md px-2.5 text-sm aria-pressed:font-medium"
          >
            {l}
          </button>
        ))}
      </div>
      {showPush && (
        <div className="px-4 pt-3 sm:px-6">
          <PushControl
            vapidKey={vapidKey}
            compact
            onDismiss={() => {
              setPushDismissed(true);
              try {
                localStorage.setItem(PUSH_DISMISSED, "1");
              } catch {
                /* per-device convenience only */
              }
            }}
          />
        </div>
      )}
      {items.length === 0 ? (
        <EmptyState
          icon={<Inbox />}
          title={
            filter === "unread"
              ? "You’re all caught up."
              : filter === "snoozed"
                ? "Nothing snoozed."
                : "Nothing here yet. Mentions, assignments, follow-ups and approvals land here."
          }
        />
      ) : (
        <ul className="divide-border mt-2 divide-y" data-testid="inbox-list">
          {items.map((n) => (
            <Row
              key={n.id}
              n={n}
              onOpen={() => {
                if (n.unread) void setRead([n.id], true);
                router.push(n.url);
              }}
              onToggleRead={() => void setRead([n.id], n.unread)}
              onSnooze={async (preset) => {
                const r = await snoozeAction(n.id, preset).catch(() => null);
                if (!r) return toast.error("Couldn’t snooze. Try again.");
                setItems((xs) => xs.filter((x) => x.id !== n.id));
                toast(preset ? "Snoozed" : "Back in your inbox");
                changed();
              }}
              snoozed={filter === "snoozed"}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function Row({
  n,
  onOpen,
  onToggleRead,
  onSnooze,
  snoozed,
}: {
  n: InboxItem;
  onOpen: () => void;
  onToggleRead: () => void;
  onSnooze: (preset: string | null) => void;
  snoozed: boolean;
}) {
  const [menu, setMenu] = useState(false);
  const Icon = ICONS[n.kind] ?? BellRing;
  return (
    <li
      data-testid="inbox-item"
      data-unread={n.unread ? "true" : undefined}
      className={cn(
        "group hover:bg-bg-subtle relative flex items-start gap-3 px-4 py-3 sm:px-6",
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
      <button type="button" onClick={onOpen} className="min-w-0 flex-1 text-left">
        <span className="flex items-center gap-2">
          <span className={cn("text-sm", n.unread ? "font-medium" : "text-fg-muted")}>
            {n.title}
          </span>
          {n.count > 1 && <span className="text-fg-subtle tabular text-xs">×{n.count}</span>}
          {n.priority === "URGENT" && (
            <span className="border-danger/30 text-danger rounded border px-1 text-[11px] font-medium">
              Urgent
            </span>
          )}
        </span>
        {n.body && <span className="text-fg-muted block truncate text-sm">{n.body}</span>}
        <span className="text-fg-subtle mt-0.5 block text-xs">
          {n.taskKey && <span className="tabular">{n.taskKey} · </span>}
          {snoozed && n.snoozedUntil
            ? `Snoozed until ${new Date(n.snoozedUntil).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}`
            : timeAgo(n.at)}
        </span>
      </button>
      <span className="flex shrink-0 items-center gap-1">
        <button
          type="button"
          onClick={onToggleRead}
          aria-label={n.unread ? "Mark as read" : "Mark as unread"}
          title={n.unread ? "Mark as read" : "Mark as unread"}
          className="text-fg-subtle hover:bg-bg-hover rounded p-1"
        >
          {n.unread ? (
            <Circle className="fill-accent text-accent size-2.5" aria-hidden />
          ) : (
            <Circle className="size-2.5 opacity-0 group-hover:opacity-100" aria-hidden />
          )}
        </button>
        <span className="relative">
          <button
            type="button"
            aria-label="Snooze"
            aria-haspopup="menu"
            aria-expanded={menu}
            onClick={() => setMenu((m) => !m)}
            className="text-fg-subtle hover:bg-bg-hover rounded p-1 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 focus:opacity-100 aria-expanded:opacity-100"
          >
            <AlarmClock className="size-4" />
          </button>
          {menu && (
            <span
              role="menu"
              onKeyDown={(e) => e.key === "Escape" && setMenu(false)}
              className="border-border bg-bg absolute top-7 right-0 z-20 flex w-44 flex-col rounded-md border p-1 shadow-lg"
            >
              {snoozed ? (
                <MenuButton onClick={() => (setMenu(false), onSnooze(null))}>Unsnooze</MenuButton>
              ) : (
                SNOOZE.map(([p, l]) => (
                  <MenuButton key={p} onClick={() => (setMenu(false), onSnooze(p))}>
                    {l}
                  </MenuButton>
                ))
              )}
            </span>
          )}
        </span>
      </span>
    </li>
  );
}

function MenuButton({ children, onClick }: { children: React.ReactNode; onClick: () => void }) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onClick}
      className="hover:bg-bg-hover h-8 rounded px-2 text-left text-sm"
    >
      {children}
    </button>
  );
}

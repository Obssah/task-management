"use client";

/**
 * In-app notifications (SPEC.md §8.1, §8.2): unread badge, toasts and the follow-up popup.
 *
 * Several tabs may be open. Each one receives the same live events, but only the tab that was
 * focused most recently shows the toast or popup; the others just update their badge. Tabs
 * agree on that through a BroadcastChannel where each announces when it gains focus.
 */
import { BellRing, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { pendingAsksAction, respondFollowUpAction, unreadCountAction } from "@/app/actions/collab";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { MAX_TOASTS, TOAST_MS } from "@/lib/domain/notifications";
import { cn } from "@/lib/utils";

export interface LiveNotification {
  id: string;
  kind: string;
  priority: "URGENT" | "NORMAL" | "LOW";
  title: string;
  body: string;
  url: string;
  count: number;
  followUpRequestId: string | null;
  approvalId: string | null;
}

export interface PendingAsk {
  id: string;
  taskId: string;
  taskKey: string;
  taskTitle: string;
  requester: string;
  note: string | null;
  state: "SENT" | "MISSED";
  respondBy: string | null;
}

interface LiveApi {
  unread: number;
  refreshUnread: () => void;
  /** Called by the realtime bridge. */
  receive: (n: LiveNotification) => void;
  readChanged: () => void;
  /** True when this tab is the one that shows popups and toasts. */
  isLeader: () => boolean;
}

const Ctx = createContext<LiveApi | null>(null);

export function useLive() {
  return useContext(Ctx);
}

/** Live task events (ids only), for open views that want to refresh. */
export const TASK_EVENT = "tm:event";

// ------------------------------------------------------------------ tab election

type TabMsg =
  | { type: "focus"; id: string; ts: number }
  | { type: "hello"; id: string }
  | { type: "bye"; id: string }
  | { type: "asks" }
  | { type: "read" };

function useTabElection(onMessage: (m: TabMsg, isLeader: () => boolean) => void) {
  const ref = useRef<{
    id: string;
    ts: number;
    others: Map<string, number>;
    bc: BroadcastChannel | null;
  } | null>(null);
  const handler = useRef(onMessage);
  useEffect(() => {
    handler.current = onMessage;
  });

  const isLeader = useCallback(() => {
    const s = ref.current;
    if (!s) return true;
    for (const [other, ts] of s.others)
      if (ts > s.ts || (ts === s.ts && other < s.id)) return false;
    return true;
  }, []);
  useEffect(() => {
    const id = crypto.randomUUID();
    const state = {
      id,
      ts: document.hasFocus() ? Date.now() : 0,
      others: new Map<string, number>(),
      bc: typeof BroadcastChannel === "function" ? new BroadcastChannel("tm-tabs") : null,
    };
    ref.current = state;
    const post = (m: TabMsg) => state.bc?.postMessage(m);
    if (state.bc)
      state.bc.onmessage = (e: MessageEvent<TabMsg>) => {
        const m = e.data;
        if (m.type === "focus") state.others.set(m.id, m.ts);
        else if (m.type === "hello") {
          state.others.set(m.id, 0);
          post({ type: "focus", id, ts: state.ts });
        } else if (m.type === "bye") state.others.delete(m.id);
        handler.current(m, isLeader);
      };
    post({ type: "hello", id });
    post({ type: "focus", id, ts: state.ts });
    const focus = () => {
      state.ts = Date.now();
      post({ type: "focus", id, ts: state.ts });
    };
    const bye = () => post({ type: "bye", id });
    window.addEventListener("focus", focus);
    window.addEventListener("pagehide", bye);
    return () => {
      window.removeEventListener("focus", focus);
      window.removeEventListener("pagehide", bye);
      bye();
      state.bc?.close();
    };
  }, [isLeader]);

  const broadcast = useCallback((m: TabMsg) => ref.current?.bc?.postMessage(m), []);
  return { isLeader, broadcast };
}

// ------------------------------------------------------------------ provider

export function LiveProvider({
  children,
  initialUnread,
  sound,
}: {
  children: ReactNode;
  initialUnread: number;
  sound: boolean;
}) {
  const [unread, setUnread] = useState(initialUnread);
  const [toasts, setToasts] = useState<LiveNotification[]>([]);
  const [asks, setAsks] = useState<PendingAsk[]>([]);
  const [leader, setLeader] = useState(true);

  const refreshUnread = useCallback(() => {
    void unreadCountAction()
      .then(setUnread)
      .catch(() => {});
  }, []);
  const refreshAsks = useCallback(() => {
    void pendingAsksAction()
      .then(setAsks)
      .catch(() => {});
  }, []);

  const { isLeader, broadcast } = useTabElection((m, leaderNow) => {
    if (m.type === "asks") refreshAsks();
    if (m.type === "read") refreshUnread();
    setLeader(leaderNow());
  });

  useEffect(() => {
    const on = () => setLeader(isLeader());
    window.addEventListener("focus", on);
    // Asks waiting from before this page opened (the app was closed when they were sent).
    const t = window.setTimeout(refreshAsks, 800);
    return () => {
      window.removeEventListener("focus", on);
      window.clearTimeout(t);
    };
  }, [isLeader, refreshAsks]);

  const receive = useCallback(
    (n: LiveNotification) => {
      // A collapsed update replaces its row; count it once.
      if (n.count <= 1) setUnread((u) => u + 1);
      else refreshUnread();
      if (n.followUpRequestId && n.kind === "follow_up_due") refreshAsks();
      if (!isLeader() || n.priority === "LOW") return;
      if (n.kind === "follow_up_due") return; // shown as the popup instead
      setToasts((ts) => [n, ...ts.filter((t) => t.id !== n.id)]);
      if (sound) blip();
    },
    [isLeader, refreshAsks, refreshUnread, sound],
  );

  const readChanged = useCallback(() => {
    refreshUnread();
    broadcast({ type: "read" });
  }, [broadcast, refreshUnread]);

  const api = useMemo(
    () => ({ unread, refreshUnread, receive, readChanged, isLeader }),
    [unread, refreshUnread, receive, readChanged, isLeader],
  );

  return (
    <Ctx.Provider value={api}>
      {children}
      <ToastStack
        toasts={toasts}
        onClose={(id) => setToasts((ts) => ts.filter((t) => t.id !== id))}
      />
      {leader && asks[0] && (
        <FollowUpPopup
          key={asks[0].id}
          ask={asks[0]}
          remaining={asks.length - 1}
          onDone={() => {
            setAsks((a) => a.slice(1));
            broadcast({ type: "asks" });
            refreshUnread();
          }}
        />
      )}
    </Ctx.Provider>
  );
}

function blip() {
  try {
    const ctx = new AudioContext();
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.value = 880;
    g.gain.setValueAtTime(0.05, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.15);
    o.connect(g).connect(ctx.destination);
    o.start();
    o.stop(ctx.currentTime + 0.15);
  } catch {
    /* sound is optional */
  }
}

// ------------------------------------------------------------------ toasts

/** Bottom-right, 6 s, paused while hovered or focused, at most 3 with "+N more" (§8.2). */
function ToastStack({
  toasts,
  onClose,
}: {
  toasts: LiveNotification[];
  onClose: (id: string) => void;
}) {
  const shown = toasts.slice(0, MAX_TOASTS);
  const more = toasts.length - shown.length;
  return (
    <div
      role="region"
      aria-label="Notifications"
      className="pointer-events-none fixed right-4 bottom-4 z-50 flex w-[min(22rem,calc(100vw-2rem))] flex-col gap-2"
    >
      <div aria-live="polite" className="flex flex-col gap-2">
        {shown.map((t) => (
          <Toast key={t.id} n={t} onClose={() => onClose(t.id)} />
        ))}
      </div>
      {more > 0 && (
        <Link
          href="/inbox"
          className="border-border bg-bg text-fg-muted hover:text-fg pointer-events-auto self-end rounded-md border px-2 py-1 text-xs shadow-sm"
        >
          +{more} more in Inbox
        </Link>
      )}
    </div>
  );
}

function Toast({ n, onClose }: { n: LiveNotification; onClose: () => void }) {
  const router = useRouter();
  const [paused, setPaused] = useState(false);
  const left = useRef(TOAST_MS);
  const sticky = n.priority === "URGENT";
  useEffect(() => {
    if (paused || sticky) return;
    const start = Date.now();
    const t = window.setTimeout(onClose, left.current);
    return () => {
      window.clearTimeout(t);
      left.current -= Date.now() - start;
    };
  }, [paused, sticky, onClose]);

  return (
    <div
      data-testid="toast"
      role={sticky ? "alert" : "status"}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      className={cn(
        "border-border bg-bg pointer-events-auto flex items-start gap-3 rounded-lg border p-3 shadow-lg",
        sticky && "border-danger/40",
      )}
    >
      <BellRing
        className={cn("mt-0.5 size-4 shrink-0", sticky ? "text-danger" : "text-fg-subtle")}
        aria-hidden
      />
      <button
        type="button"
        className="min-w-0 flex-1 text-left"
        onClick={() => {
          onClose();
          router.push(n.url);
        }}
      >
        <span className="block text-sm font-medium">{n.title}</span>
        {n.body && <span className="text-fg-muted line-clamp-2 block text-sm">{n.body}</span>}
      </button>
      <button
        type="button"
        aria-label="Dismiss notification"
        onClick={onClose}
        className="text-fg-subtle hover:text-fg -m-1 rounded p-1"
      >
        <X className="size-4" />
      </button>
    </div>
  );
}

// ------------------------------------------------------------------ follow-up popup

/** §7.3: a follow-up ask is answered, not dismissed. */
function FollowUpPopup({
  ask,
  remaining,
  onDone,
}: {
  ask: PendingAsk;
  remaining: number;
  onDone: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Modal
      open
      onOpenChange={() => {}}
      dismissible={false}
      title={`${ask.requester} asked for an update`}
      description={`${ask.taskKey} ${ask.taskTitle}`}
    >
      <form
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          setBusy(true);
          const r = await respondFollowUpAction(ask.id, {
            progress: f.get("progress"),
            notes: f.get("notes"),
            blockers: f.get("blockers"),
          }).catch(() => ({ ok: false as const, error: "Couldn’t send. Try again." }));
          setBusy(false);
          if (!r.ok) return setError(r.error);
          onDone();
        }}
      >
        {ask.note && <p className="bg-bg-subtle rounded-md p-2 text-sm">“{ask.note}”</p>}
        {ask.state === "MISSED" && (
          <p className="text-warning text-sm">
            The reply window has passed. Your answer will be marked late.
          </p>
        )}
        <label className="block space-y-1">
          <span className="text-sm font-medium">Progress</span>
          <Input
            name="progress"
            type="number"
            min={0}
            max={100}
            required
            aria-describedby="fu-pct-hint"
          />
          <span id="fu-pct-hint" className="text-fg-subtle text-xs">
            Percent complete, 0 to 100.
          </span>
        </label>
        <label className="block space-y-1">
          <span className="text-sm font-medium">Notes</span>
          <Input name="notes" placeholder="What changed since the last update" required />
        </label>
        <label className="block space-y-1">
          <span className="text-sm font-medium">Blockers</span>
          <Input name="blockers" placeholder="Optional" />
        </label>
        {error && (
          <p role="alert" className="text-danger text-sm">
            {error}
          </p>
        )}
        <div className="flex items-center justify-between gap-2 pt-2">
          <span className="text-fg-subtle text-xs">
            {remaining > 0 ? `${remaining} more waiting` : "Posted as a comment on the task"}
          </span>
          <Button type="submit" variant="primary" disabled={busy}>
            Send update
          </Button>
        </div>
      </form>
    </Modal>
  );
}

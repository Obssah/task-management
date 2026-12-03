"use client";

/**
 * Live connection to the realtime gateway (SPEC.md §2.4, §8). Connects after the page is idle,
 * so it never weighs on first load, and asks for a fresh token on every (re)connect.
 *
 * - access removed: the page that was showing restricted content is replaced at once and the
 *   person is taken home;
 * - notifications and read-state changes, handed to the in-app notification layer;
 * - task events (ids only), re-broadcast in the page for open views;
 * - focus: the tab reports when it is focused (and repeats it while it is), so the worker
 *   pushes to devices only when no tab is in front of the person (§8.2).
 */
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/dialog";
import { TASK_EVENT, useLive, type LiveNotification } from "./live";

async function fetchToken(): Promise<{ token: string; url: string } | null> {
  try {
    const res = await fetch("/api/realtime-token", {
      cache: "no-store",
      credentials: "same-origin",
    });
    return res.ok ? ((await res.json()) as { token: string; url: string }) : null;
  } catch {
    return null;
  }
}

export function RealtimeBridge() {
  const router = useRouter();
  const [revoked, setRevoked] = useState(false);
  const live = useLive();
  const liveRef = useRef(live);
  useEffect(() => {
    liveRef.current = live;
  });

  useEffect(() => {
    let socket: { disconnect: () => void } | null = null;
    let heartbeat: number | undefined;
    const offs: (() => void)[] = [];
    let cancelled = false;
    const start = async () => {
      const first = await fetchToken();
      if (!first || cancelled) return;
      const { io } = await import("socket.io-client");
      if (cancelled) return;
      const s = io(first.url, {
        transports: ["websocket"],
        // A fresh token on every reconnect; the first one is already in hand.
        auth: (cb) => {
          if (first.token) {
            const t = first.token;
            first.token = "";
            return cb({ token: t });
          }
          void fetchToken().then((r) => cb({ token: r?.token ?? "" }));
        },
      });
      s.on("access-revoked", () => {
        setRevoked(true);
        // Leave the page that may be showing content they can no longer see.
        router.replace("/my-tasks");
        router.refresh();
      });
      s.on("notification", (n: LiveNotification) => liveRef.current?.receive(n));
      s.on("notifications-read", () => liveRef.current?.refreshUnread());
      s.on("event", (e: unknown) =>
        window.dispatchEvent(new CustomEvent(TASK_EVENT, { detail: e })),
      );

      // Focus reporting with a heartbeat shorter than the server-side expiry.
      const report = () =>
        s.emit("focus", document.visibilityState === "visible" && document.hasFocus());
      s.on("connect", () => {
        // Lets tests (and support) see that the live connection is up.
        document.documentElement.dataset.realtime = "connected";
        report();
      });
      s.on("disconnect", () => {
        document.documentElement.dataset.realtime = "disconnected";
      });
      const onFocus = () => report();
      window.addEventListener("focus", onFocus);
      window.addEventListener("blur", onFocus);
      document.addEventListener("visibilitychange", onFocus);
      offs.push(() => {
        window.removeEventListener("focus", onFocus);
        window.removeEventListener("blur", onFocus);
        document.removeEventListener("visibilitychange", onFocus);
      });
      heartbeat = window.setInterval(() => {
        if (document.hasFocus()) report();
      }, 30_000);
      socket = s;
    };
    const idle = (cb: () => void) => {
      if (typeof window.requestIdleCallback === "function")
        window.requestIdleCallback(cb, { timeout: 4000 });
      else setTimeout(cb, 2500);
    };
    const handle = window.setTimeout(() => idle(() => void start()), 1500);
    return () => {
      cancelled = true;
      window.clearTimeout(handle);
      window.clearInterval(heartbeat);
      offs.forEach((f) => f());
      socket?.disconnect();
    };
  }, [router]);

  return (
    <Modal
      open={revoked}
      onOpenChange={() => {}}
      dismissible={false}
      title="Your access changed"
      description="You no longer have access to something you had open, so we took you back to My Tasks."
    >
      <div className="flex justify-end">
        <Button variant="primary" onClick={() => setRevoked(false)} autoFocus>
          OK
        </Button>
      </div>
    </Modal>
  );
}

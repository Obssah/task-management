"use client";

/**
 * Live connection to the realtime gateway (SPEC.md §2.4, §8). Connects after the page is idle,
 * so it never weighs on first load, and asks for a fresh token on every (re)connect.
 *
 * Today it handles one message: access removed. The page that was showing restricted content
 * is replaced at once and the person is taken home. From phase 4 it also carries live updates.
 */
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/dialog";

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

  useEffect(() => {
    let socket: { disconnect: () => void } | null = null;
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

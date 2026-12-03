"use client";

/**
 * Device notifications (SPEC.md §8.2). Permission is asked only when the person chooses to
 * turn them on, never on page load. When the browser has blocked them we say how to undo
 * that, and on iPhone and iPad we explain that the app must be added to the home screen first.
 */
import { BellOff, BellRing, Smartphone } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { toast } from "@/lib/toast";
import { Button } from "@/components/ui/button";

export type PushState = "unsupported" | "ios-needs-install" | "denied" | "off" | "on" | "loading";

const isIos = () =>
  /iPad|iPhone|iPod/.test(navigator.userAgent) ||
  (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const isStandalone = () =>
  window.matchMedia("(display-mode: standalone)").matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true;

function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + padding).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

async function currentState(): Promise<PushState> {
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window))
    return isIos() && !isStandalone() ? "ios-needs-install" : "unsupported";
  if (Notification.permission === "denied") return "denied";
  const reg = await navigator.serviceWorker.getRegistration("/");
  const sub = await reg?.pushManager.getSubscription();
  return sub && Notification.permission === "granted" ? "on" : "off";
}

export function usePush(vapidKey: string | null) {
  const [state, setState] = useState<PushState>("loading");
  useEffect(() => {
    void currentState().then(setState);
  }, []);

  const enable = async () => {
    if (!vapidKey) {
      toast.error("Device notifications aren’t set up on this server yet.");
      return;
    }
    setState("loading");
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setState(permission === "denied" ? "denied" : "off");
        return;
      }
      const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
      await navigator.serviceWorker.ready;
      const sub =
        (await reg.pushManager.getSubscription()) ??
        (await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(vapidKey),
        }));
      const res = await fetch("/api/push", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(sub.toJSON()),
      });
      if (!res.ok) throw new Error("save failed");
      setState("on");
      toast("Notifications are on for this device");
    } catch {
      setState(await currentState());
      toast.error("Couldn’t turn on notifications. Try again.");
    }
  };

  const disable = async () => {
    setState("loading");
    try {
      const reg = await navigator.serviceWorker.getRegistration("/");
      const sub = await reg?.pushManager.getSubscription();
      if (sub) {
        await fetch("/api/push", {
          method: "DELETE",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ endpoint: sub.endpoint }),
        });
        await sub.unsubscribe();
      }
    } finally {
      setState(await currentState());
    }
  };

  return { state, enable, disable };
}

/** The explanation shown for each state, plus the action. */
export function PushControl({
  vapidKey,
  compact,
  onDismiss,
}: {
  vapidKey: string | null;
  compact?: boolean;
  onDismiss?: () => void;
}) {
  const { state, enable, disable } = usePush(vapidKey);
  if (state === "loading")
    return compact ? null : <p className="text-fg-subtle text-sm">Checking this device…</p>;
  if (compact && (state === "on" || state === "unsupported")) return null;
  // The Inbox shows short one-line strips. They appear after hydration, so they must stay
  // smaller than any server-rendered row or they become the page's largest paint (LCP).
  // The full explanations live in Settings → Notifications.
  if (compact && state === "off")
    return (
      <div className="text-fg-muted flex flex-wrap items-center gap-2 text-xs">
        <BellRing className="text-accent-text size-3.5" aria-hidden />
        <span>Device notifications are off.</span>
        <button
          type="button"
          onClick={() => void enable()}
          className="text-accent-text font-medium hover:underline"
        >
          Turn on
        </button>
        {onDismiss && (
          <button type="button" onClick={onDismiss} className="hover:text-fg hover:underline">
            Not now
          </button>
        )}
      </div>
    );

  if (compact && state === "denied")
    return (
      <div className="text-fg-muted flex flex-wrap items-center gap-2 text-xs">
        <BellOff className="text-warning size-3.5" aria-hidden />
        <span>Device notifications are blocked.</span>
        <Link
          href="/settings/notifications"
          className="text-accent-text font-medium hover:underline"
        >
          How to allow them
        </Link>
        {onDismiss && (
          <button type="button" onClick={onDismiss} className="hover:text-fg hover:underline">
            Not now
          </button>
        )}
      </div>
    );

  const box = "border-border flex flex-wrap items-start gap-3 rounded-md border p-3 text-sm";
  if (state === "ios-needs-install")
    return (
      <div className={box} role="note">
        <Smartphone className="text-fg-subtle mt-0.5 size-4 shrink-0" aria-hidden />
        <p className="min-w-0 flex-1">
          On iPhone and iPad, notifications work once the app is on your home screen: tap{" "}
          <span className="font-medium">Share</span>, then{" "}
          <span className="font-medium">Add to Home Screen</span>, and open it from there.
        </p>
        {onDismiss && (
          <Button size="sm" variant="ghost" onClick={onDismiss}>
            Not now
          </Button>
        )}
      </div>
    );
  if (state === "unsupported")
    return <p className="text-fg-subtle text-sm">This browser can’t show device notifications.</p>;
  if (state === "denied")
    return (
      <div className={box} role="note">
        <BellOff className="text-warning mt-0.5 size-4 shrink-0" aria-hidden />
        <p className="min-w-0 flex-1">
          Notifications are blocked for this site in your browser. To allow them, open the site
          settings (the icon next to the address) and set Notifications to Allow, then reload.
          You’ll still see everything in your Inbox and by email.
        </p>
        {onDismiss && (
          <Button size="sm" variant="ghost" onClick={onDismiss}>
            Not now
          </Button>
        )}
      </div>
    );
  if (state === "on")
    return (
      <div className="flex items-center gap-3 text-sm">
        <BellRing className="text-success size-4" aria-hidden />
        <span className="flex-1">Device notifications are on for this browser.</span>
        <Button size="sm" onClick={() => void disable()}>
          Turn off
        </Button>
      </div>
    );
  return (
    <div className={box}>
      <BellRing className="text-accent-text mt-0.5 size-4 shrink-0" aria-hidden />
      <p className="min-w-0 flex-1">
        Get a notification on this device for follow-ups, approvals and mentions when the app isn’t
        open. You choose which ones in Notification settings.
      </p>
      <div className="flex gap-2">
        {onDismiss && (
          <Button size="sm" variant="ghost" onClick={onDismiss}>
            Not now
          </Button>
        )}
        <Button size="sm" variant="primary" onClick={() => void enable()}>
          Turn on
        </Button>
      </div>
    </div>
  );
}

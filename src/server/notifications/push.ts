/**
 * Web Push (§8.2) behind an interface so tests can use a fake. Without VAPID keys push is
 * simply off: people get toasts in the app and email instead.
 */
import webpush from "web-push";
import type { DeviceMessage } from "@/lib/domain/notifications";
import { isPushServiceUrl } from "@/lib/push-endpoint";

export interface PushTarget {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface PushMessage extends DeviceMessage {
  tag: string;
  urgent: boolean;
}

export type PushOutcome = "ok" | "gone" | "error";

export interface PushSender {
  send(target: PushTarget, msg: PushMessage): Promise<PushOutcome>;
}

export function vapidPublicKey(): string | null {
  return process.env.VAPID_PUBLIC_KEY || null;
}

export function createWebPushSender(): PushSender | null {
  const pub = process.env.VAPID_PUBLIC_KEY;
  const priv = process.env.VAPID_PRIVATE_KEY;
  if (!pub || !priv) return null;
  // The subject identifies the sender to push services; it is not shown to anyone.
  webpush.setVapidDetails(process.env.VAPID_SUBJECT ?? "mailto:notifications@invalid", pub, priv);
  return {
    async send(t, msg) {
      // Rows saved before endpoints were checked are dropped rather than contacted (SSRF).
      if (!isPushServiceUrl(t.endpoint)) return "gone";
      try {
        await webpush.sendNotification(
          { endpoint: t.endpoint, keys: { p256dh: t.p256dh, auth: t.auth } },
          JSON.stringify(msg),
          { TTL: 60 * 60 * 24, urgency: msg.urgent ? "high" : "normal" },
        );
        return "ok";
      } catch (e) {
        const status = (e as { statusCode?: number }).statusCode;
        // Expired or unsubscribed: the subscription is removed (§8.2).
        return status === 404 || status === 410 ? "gone" : "error";
      }
    },
  };
}

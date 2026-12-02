import { createServer, type Server as HttpServer } from "node:http";
import { createAdapter } from "@socket.io/redis-adapter";
import { Redis } from "ioredis";
import { Server } from "socket.io";
import { EVENTS_CHANNEL } from "./outbox-relay";
import { verifyRealtimeToken } from "./realtime-token";

export interface RealtimeOptions {
  redisUrl: string;
  secret: string;
  corsOrigin: string;
}

interface RealtimeEvent {
  auditId: string;
  action: string;
  entityType: string;
  entityId: string;
  workspaceId: string | null;
  recipients: string[];
}

/**
 * Realtime gateway (SPEC.md §2.2, §1.3). Connections must present a valid token. Each socket
 * joins only its own user room; workspace channels stay refused until the policy module is
 * wired to subscriptions in phase 1 (deny by default).
 */
export async function createRealtimeServer(
  opts: RealtimeOptions,
): Promise<{ http: HttpServer; io: Server; close: () => Promise<void> }> {
  const pub = new Redis(opts.redisUrl, { lazyConnect: false });
  const sub = pub.duplicate();
  const events = pub.duplicate();

  const http = createServer((req, res) => {
    if (req.url === "/health") {
      const ok = pub.status === "ready";
      res.writeHead(ok ? 200 : 503, { "content-type": "application/json" });
      res.end(JSON.stringify({ status: ok ? "ok" : "degraded", service: "realtime" }));
      return;
    }
    res.writeHead(404).end();
  });

  const io = new Server(http, {
    cors: { origin: opts.corsOrigin, credentials: true },
    adapter: createAdapter(pub, sub),
  });

  io.use((socket, next) => {
    const token =
      typeof socket.handshake.auth?.token === "string" ? socket.handshake.auth.token : "";
    const userId = verifyRealtimeToken(token, opts.secret);
    if (!userId) return next(new Error("unauthorized"));
    socket.data.userId = userId;
    next();
  });

  io.on("connection", (socket) => {
    void socket.join(`user:${socket.data.userId as string}`);
    socket.on("subscribe", (_channel: unknown, ack?: (r: { ok: boolean }) => void) => {
      ack?.({ ok: false });
    });
  });

  await events.subscribe(EVENTS_CHANNEL);
  events.on("message", (_ch, raw) => {
    let e: RealtimeEvent;
    try {
      e = JSON.parse(raw) as RealtimeEvent;
    } catch {
      return;
    }
    for (const userId of e.recipients) {
      io.to(`user:${userId}`).emit("event", {
        id: e.auditId,
        action: e.action,
        entityType: e.entityType,
        entityId: e.entityId,
      });
    }
  });

  return {
    http,
    io,
    close: async () => {
      await new Promise<void>((r) => io.close(() => r()));
      events.disconnect();
      pub.disconnect();
      sub.disconnect();
    },
  };
}

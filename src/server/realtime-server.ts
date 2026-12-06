import { createServer, type Server as HttpServer } from "node:http";
import { PrismaClient } from "@prisma/client";
import { createAdapter } from "@socket.io/redis-adapter";
import { Redis } from "ioredis";
import { Server } from "socket.io";
import { canSeeTask, canSeeWorkspace, isUuid } from "./access";
import { EVENTS_CHANNEL, type RealtimePayload } from "./outbox-relay";
import { markActive } from "./activity";
import { setTabFocus } from "./notifications/focus";
import { verifyRealtimeToken } from "./realtime-token";

export interface RealtimeOptions {
  redisUrl: string;
  secret: string;
  /** Also accepted while REALTIME_SECRET changes (REALTIME_SECRET_PREVIOUS). */
  previousSecret?: string;
  corsOrigin: string;
  prisma?: PrismaClient;
}

/** Room names. Task rooms carry their workspace so access loss can drop them by prefix. */
export const rooms = {
  user: (id: string) => `user:${id}`,
  workspace: (id: string) => `ws:${id}`,
  task: (workspaceId: string, taskId: string) => `ws:${workspaceId}:task:${taskId}`,
};

/**
 * Realtime gateway (SPEC.md §1.3, §2.2, §2.4).
 * - Connections need a valid short-lived token.
 * - Subscribing to a workspace or task is checked against the database every time; restricted
 *   content is refused to non-members exactly like missing content.
 * - Events reach only recipients the relay re-checked; workspace/task rooms get ids only.
 * - On an access-removed notice the user's sockets leave every room of that workspace (or
 *   those tasks) at once, then get a content-free "access-revoked" message.
 */
export async function createRealtimeServer(
  opts: RealtimeOptions,
): Promise<{ http: HttpServer; io: Server; close: () => Promise<void> }> {
  const prisma = opts.prisma ?? new PrismaClient();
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

  const secrets = opts.previousSecret ? [opts.secret, opts.previousSecret] : [opts.secret];
  io.use((socket, next) => {
    const token =
      typeof socket.handshake.auth?.token === "string" ? socket.handshake.auth.token : "";
    const userId = verifyRealtimeToken(token, secrets);
    if (!userId) return next(new Error("unauthorized"));
    socket.data.userId = userId;
    next();
  });

  io.on("connection", (socket) => {
    const userId = socket.data.userId as string;
    void socket.join(rooms.user(userId));
    socket.on("subscribe", async (channel: unknown, ack?: (r: { ok: boolean }) => void) => {
      const reply = (ok: boolean) => (typeof ack === "function" ? ack({ ok }) : undefined);
      try {
        const [kind, id] = typeof channel === "string" ? channel.split(":") : [];
        if (
          kind === "workspace" &&
          id &&
          isUuid(id) &&
          (await canSeeWorkspace(prisma, userId, id))
        ) {
          await socket.join(rooms.workspace(id));
          return reply(true);
        }
        if (kind === "task" && id && isUuid(id) && (await canSeeTask(prisma, userId, id))) {
          const t = await prisma.task.findUnique({
            where: { id },
            select: { project: { select: { workspaceId: true } } },
          });
          if (t) {
            await socket.join(rooms.task(t.project.workspaceId, id));
            return reply(true);
          }
        }
        reply(false); // missing and forbidden look the same
      } catch {
        reply(false);
      }
    });
    // §8.2: tabs say when they gain or lose focus (and repeat it while focused), so the
    // worker knows whether to push. The entry expires if the tab vanishes.
    socket.on("focus", (focused: unknown) => {
      void setTabFocus(pub, userId, socket.id, focused === true).catch(() => {});
      // §6.1 last active: a focused tab is activity; the worker flushes it to the database.
      if (focused === true) void markActive(pub, userId).catch(() => {});
    });
    socket.on("disconnect", () => {
      void setTabFocus(pub, userId, socket.id, false).catch(() => {});
    });
    socket.on("unsubscribe", async (channel: unknown) => {
      if (typeof channel !== "string") return;
      for (const r of socket.rooms)
        if (
          r !== rooms.user(userId) &&
          (r.endsWith(`:${channel.split(":")[1]}`) || r === `ws:${channel.split(":")[1]}`)
        )
          await socket.leave(r);
    });
  });

  await events.subscribe(EVENTS_CHANNEL);
  events.on("message", (_ch, raw) => {
    let e: RealtimePayload;
    try {
      e = JSON.parse(raw) as RealtimePayload;
    } catch {
      return;
    }
    void deliver(e);
  });

  async function deliver(e: RealtimePayload) {
    if (e.notice?.kind === "session_revoked") {
      // Deactivated or signed out everywhere: live connections end now, not at token expiry.
      for (const userId of e.recipients) io.in(rooms.user(userId)).disconnectSockets(true);
      return;
    }
    if (e.notice?.kind === "access_revoked") {
      for (const userId of e.recipients) {
        const sockets = await io.in(rooms.user(userId)).fetchSockets();
        for (const s of sockets) {
          for (const r of s.rooms) {
            const lostWorkspace =
              e.notice.workspaceId &&
              (r === rooms.workspace(e.notice.workspaceId) ||
                r.startsWith(`${rooms.workspace(e.notice.workspaceId)}:`));
            const lostTask = e.notice.taskIds.some((t) => r.endsWith(`:task:${t}`));
            if (lostWorkspace || lostTask) s.leave(r);
          }
        }
        // Ids only so the open page can close what it was showing; never titles or names.
        io.to(rooms.user(userId)).emit("access-revoked", {
          workspaceId: e.notice.workspaceId,
          taskIds: e.notice.taskIds,
        });
      }
      return;
    }
    if (e.notification) {
      // Content only to the recipient's own room, after the worker's permission re-check.
      for (const userId of e.recipients)
        io.to(rooms.user(userId)).emit("notification", e.notification);
      return;
    }
    if (e.read) {
      for (const userId of e.recipients)
        io.to(rooms.user(userId)).emit("notifications-read", e.read);
      return;
    }
    const summary = {
      id: e.auditId,
      action: e.action,
      entityType: e.entityType,
      entityId: e.entityId,
    };
    for (const userId of e.recipients) io.to(rooms.user(userId)).emit("event", summary);
  }

  return {
    http,
    io,
    close: async () => {
      await new Promise<void>((r) => io.close(() => r()));
      events.disconnect();
      pub.disconnect();
      sub.disconnect();
      if (!opts.prisma) await prisma.$disconnect();
    },
  };
}

import { createServer } from "node:http";
import { PrismaClient } from "@prisma/client";
import { Queue, Worker } from "bullmq";
import { Redis } from "ioredis";
import { relayOnce } from "../src/server/outbox-relay";
import { purgeTrash, runScheduledRecurrences } from "../src/server/tasks/service";

async function main() {
  const prisma = new PrismaClient();
  const redisUrl = process.env.REDIS_URL ?? "redis://localhost:6379";
  const redis = new Redis(redisUrl);
  const connection = new Redis(redisUrl, { maxRetriesPerRequest: null });
  const retentionDays = Number(process.env.AUDIT_RETENTION_DAYS ?? 3650);
  let stopping = false;
  let lastRelayOk = Date.now();

  // Outbox relay loop (SPEC.md §8.1).
  async function relayLoop() {
    while (!stopping) {
      try {
        const n = await relayOnce(prisma, redis);
        lastRelayOk = Date.now();
        if (n === 0) await new Promise((r) => setTimeout(r, 500));
      } catch (err) {
        console.error(
          JSON.stringify({ level: "error", msg: "outbox relay failed", err: String(err) }),
        );
        await new Promise((r) => setTimeout(r, 2000));
      }
    }
  }

  // Scheduled system jobs. The audit purge is the only path that deletes audit rows (§6.3).
  const queue = new Queue("system", { connection });
  await queue.upsertJobScheduler(
    "audit-retention",
    { pattern: "15 3 * * *" },
    { name: "audit-retention" },
  );
  // §3.4 recurring tasks created on schedule; §3.3 Trash emptied after 30 days.
  await queue.upsertJobScheduler("recurrences", { every: 60_000 }, { name: "recurrences" });
  await queue.upsertJobScheduler("trash-purge", { pattern: "45 3 * * *" }, { name: "trash-purge" });

  const worker = new Worker(
    "system",
    async (job) => {
      if (job.name === "audit-retention") {
        const cutoff = new Date(Date.now() - retentionDays * 86_400_000);
        const purged = await prisma.$transaction(async (tx) => {
          await tx.$executeRaw`SELECT set_config('app.audit_purge', 'on', true)`;
          const n = await tx.$executeRaw`DELETE FROM audit_log WHERE created_at < ${cutoff}`;
          await tx.auditLog.create({
            data: {
              orgId: "00000000-0000-0000-0000-000000000000",
              action: "audit.purge",
              entityType: "audit_log",
              entityId: "00000000-0000-0000-0000-000000000000",
              changes: { cutoff: cutoff.toISOString(), purged: n },
              source: "SYSTEM",
            },
          });
          return n;
        });
        return { purged };
      }
      if (job.name === "recurrences") return { created: await runScheduledRecurrences() };
      if (job.name === "trash-purge") return { purged: await purgeTrash() };
      throw new Error(`unknown job ${job.name}`);
    },
    { connection },
  );

  const port = Number(process.env.WORKER_HEALTH_PORT ?? 3002);
  createServer((req, res) => {
    if (req.url === "/health") {
      const ok = redis.status === "ready" && Date.now() - lastRelayOk < 30_000;
      res.writeHead(ok ? 200 : 503, { "content-type": "application/json" });
      res.end(JSON.stringify({ status: ok ? "ok" : "degraded", service: "worker" }));
      return;
    }
    res.writeHead(404).end();
  }).listen(port, () =>
    console.log(JSON.stringify({ level: "info", msg: "worker started", healthPort: port })),
  );

  void relayLoop();

  for (const sig of ["SIGTERM", "SIGINT"] as const) {
    process.on(sig, async () => {
      stopping = true;
      // Stop taking jobs; running jobs finish (jobs are idempotent, §13.4).
      await worker.close();
      await queue.close();
      await prisma.$disconnect();
      redis.disconnect();
      connection.disconnect();
      process.exit(0);
    });
  }
}

main().catch((err) => {
  console.error(JSON.stringify({ level: "fatal", msg: "startup failed", err: String(err) }));
  process.exit(1);
});

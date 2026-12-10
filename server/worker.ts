import { createServer } from "node:http";
import { assertDeployEnv } from "../src/server/env-check";
import { PrismaClient } from "@prisma/client";
import { Queue, Worker } from "bullmq";
import { Redis } from "ioredis";
import { flushActivity } from "../src/server/activity";
import { runApprovalEscalations } from "../src/server/approvals";
import { runFollowUps } from "../src/server/follow-ups";
import { mailer } from "../src/server/mailer";
import {
  deliverNotification,
  emailUnreadUrgent,
  sendDigests,
  type DeliveryDeps,
} from "../src/server/notifications/deliver";
import type { NotifyPayload } from "../src/server/notifications/enqueue";
import { createWebPushSender } from "../src/server/notifications/push";
import { relayOnce } from "../src/server/outbox-relay";
import { runAutomations } from "../src/server/integrations/automations";
import { runImports } from "../src/server/integrations/imports";
import { safePost } from "../src/server/integrations/http";
import {
  deliverDue,
  fanOutHooks,
  type IntegrationPayload,
} from "../src/server/integrations/webhooks";
import { runAttendanceJobs } from "../src/server/attendance/jobs";
import { runRetention } from "../src/server/retention";
import { runDueReminders } from "../src/server/reminders";
import { purgeTrash, runScheduledRecurrences } from "../src/server/tasks/service";
import { runForgottenTimers } from "../src/server/time/timers";
import { runExports, runReportSchedules } from "../src/server/kpi/exports";
import { runKpiSnapshots } from "../src/server/kpi/facts";

async function main() {
  assertDeployEnv("worker");
  const prisma = new PrismaClient();
  const redisUrl = process.env.REDIS_URL ?? "redis://localhost:6379";
  const redis = new Redis(redisUrl);
  const connection = new Redis(redisUrl, { maxRetriesPerRequest: null });
  let stopping = false;
  let lastRelayOk = Date.now();
  const delivery: DeliveryDeps = {
    prisma,
    redis,
    push: createWebPushSender(),
    mailer,
    appUrl: process.env.APP_URL ?? "http://localhost:3000",
  };
  const deliver = (orgId: string, payload: unknown) =>
    deliverNotification(delivery, orgId, payload as NotifyPayload);

  // §10: one audited change → webhook and chat deliveries, then matching automation rules.
  const integrate = async (orgId: string, payload: unknown) => {
    const p = payload as IntegrationPayload;
    await fanOutHooks(orgId, p);
    await runAutomations(orgId, p);
  };

  // Webhook delivery loop: signed POSTs with backoff (§10).
  async function webhookLoop() {
    while (!stopping) {
      try {
        const n = await deliverDue({ post: safePost, appUrl: delivery.appUrl });
        if (n === 0) await new Promise((r) => setTimeout(r, 1000));
      } catch (err) {
        console.error(
          JSON.stringify({ level: "error", msg: "webhook delivery failed", err: String(err) }),
        );
        await new Promise((r) => setTimeout(r, 5000));
      }
    }
  }

  // Outbox relay loop (SPEC.md §8.1).
  async function relayLoop() {
    while (!stopping) {
      try {
        const n = await relayOnce(prisma, redis, 100, { deliver, integrate });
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
  // §7.3 follow-ups, §7.4 approval reminders/escalation, §8.1 due reminders, §8.2 urgent
  // email fallback, §8.1 digests. Each is idempotent, so a repeated run does no harm.
  await queue.upsertJobScheduler("collaboration", { every: 60_000 }, { name: "collaboration" });
  // §9 nightly KPI snapshot. Hourly, so each organisation's day closes soon after its own
  // midnight; a day already closed is only re-checked for corrections.
  await queue.upsertJobScheduler(
    "kpi-snapshot",
    { pattern: "7 * * * *" },
    { name: "kpi-snapshot" },
  );
  // §9 exports are background jobs; scheduled reports queue exports when due.
  await queue.upsertJobScheduler("exports", { every: 2_000 }, { name: "exports" });
  // §15 attendance: clock-in reminders, forgotten clock outs, absences, photo retention.
  await queue.upsertJobScheduler("attendance", { every: 300_000 }, { name: "attendance" });
  // §10 imports: one job per run; a job abandoned by a dead worker resumes after 5 minutes.
  await queue.upsertJobScheduler("imports", { every: 2_000 }, { name: "imports" });

  const worker = new Worker(
    "system",
    async (job) => {
      // §6.3 retention: the only path that deletes audit entries; logs each purge.
      if (job.name === "audit-retention") return { orgs: await runRetention(prisma) };
      if (job.name === "recurrences") return { created: await runScheduledRecurrences() };
      if (job.name === "trash-purge") return { purged: await purgeTrash() };
      if (job.name === "kpi-snapshot") return await runKpiSnapshots(new Date(), prisma);
      if (job.name === "imports") return { created: await runImports(prisma) };
      if (job.name === "attendance") return await runAttendanceJobs(new Date(), prisma);
      if (job.name === "exports") {
        const scheduled = await runReportSchedules(prisma);
        return { scheduled, built: await runExports(prisma) };
      }
      if (job.name === "collaboration") {
        const now = new Date();
        return {
          // §5.4 forgotten timers and §5.5 estimate thresholds on running time.
          timers: await runForgottenTimers(now, prisma),
          // §6.1 last-active heartbeats, from Redis to the database.
          active: await flushActivity(redis, prisma),
          followUps: await runFollowUps(now, prisma),
          approvals: await runApprovalEscalations(now, prisma),
          reminders: await runDueReminders(now, prisma),
          urgentEmails: await emailUnreadUrgent({ ...delivery, now: () => now }),
          digests: await sendDigests({ ...delivery, now: () => now }),
        };
      }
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
  void webhookLoop();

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

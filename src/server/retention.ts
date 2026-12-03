/**
 * Retention (SPEC.md §6.3, §6.1). The ONE path that deletes audit entries: it switches on
 * `app.audit_purge` inside its own transaction (the table's trigger refuses every other UPDATE
 * or DELETE) and logs each purge as a new audit entry. Activity telemetry has its own, shorter
 * retention.
 */
import type { PrismaClient } from "@prisma/client";

const DAY = 86_400_000;
/** Rows removed per transaction, so a large first purge doesn't hold one long lock. */
const BATCH = 5_000;

export interface RetentionResult {
  orgId: string;
  auditPurged: number;
  viewsPurged: number;
}

export async function runRetention(
  db: PrismaClient,
  now = new Date(),
  opts: { orgId?: string } = {},
): Promise<RetentionResult[]> {
  const orgs = await db.organization.findMany({
    where: opts.orgId ? { id: opts.orgId } : undefined,
    select: { id: true, auditRetentionDays: true, activityRetentionDays: true },
  });
  const out: RetentionResult[] = [];
  for (const o of orgs) {
    const auditCutoff = new Date(now.getTime() - Math.max(30, o.auditRetentionDays) * DAY);
    let auditPurged = 0;
    for (;;) {
      const n = await db.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.audit_purge', 'on', true)`;
        return tx.$executeRaw`
          DELETE FROM audit_log WHERE id IN (
            SELECT id FROM audit_log
            WHERE org_id = ${o.id}::uuid AND created_at < ${auditCutoff}
            LIMIT ${BATCH})`;
      });
      auditPurged += n;
      if (n < BATCH) break;
    }
    if (auditPurged > 0)
      await db.auditLog.create({
        data: {
          orgId: o.id,
          action: "audit.purge",
          entityType: "organization",
          entityId: o.id,
          changes: {
            before: auditCutoff.toISOString(),
            purged: auditPurged,
            retentionDays: o.auditRetentionDays,
          },
          source: "SYSTEM",
        },
      });
    const viewCutoff = new Date(now.getTime() - Math.max(7, o.activityRetentionDays) * DAY);
    const views = await db.taskView.deleteMany({
      where: { orgId: o.id, lastAt: { lt: viewCutoff } },
    });
    out.push({ orgId: o.id, auditPurged, viewsPurged: views.count });
  }
  return out;
}

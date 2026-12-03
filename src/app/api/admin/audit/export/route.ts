/** Org audit log CSV export (SPEC.md §6.3), same scope and filters as the screen. Audited. */
import { NextResponse } from "next/server";
import { csv } from "@/lib/xlsx";
import { recordEvent } from "@/server/audit";
import { auditCsvRows, auditScope, listAuditLog } from "@/server/audit-log";
import { prisma } from "@/server/db";
import { allow, tooMany } from "@/server/rate-limit";
import { getCurrentUser } from "@/server/session";

export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ ok: false }, { status: 401 });
  if (!(await allow("export", user.id))) return tooMany();
  if (!(await auditScope(user))) return NextResponse.json({ ok: false }, { status: 404 });
  const p = new URL(req.url).searchParams;
  const filter = {
    q: p.get("q") ?? undefined,
    actorId: p.get("actor") ?? undefined,
    action: p.get("action") ?? undefined,
    entityType: p.get("type") ?? undefined,
    source: p.get("source") ?? undefined,
    from: p.get("from") ?? undefined,
    to: p.get("to") ?? undefined,
  };
  const rows = await listAuditLog(user, { ...filter, limit: 10_000 });
  await prisma.$transaction((tx) =>
    recordEvent(tx, {
      orgId: user.orgId,
      actorId: user.id,
      action: "audit.export",
      entityType: "organization",
      entityId: user.orgId,
      changes: { ...filter, rows: rows.length },
      source: "WEB",
    }),
  );
  const day = new Date().toISOString().slice(0, 10);
  return new NextResponse(csv(auditCsvRows(rows)), {
    headers: {
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="audit-log-${day}.csv"`,
    },
  });
}

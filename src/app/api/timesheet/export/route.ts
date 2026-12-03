/** Timesheet export (SPEC.md §5.6): CSV or XLSX of one week, as the viewer may see it. */
import { NextResponse } from "next/server";
import { csv, xlsx } from "@/lib/xlsx";
import { recordEvent } from "@/server/audit";
import { prisma } from "@/server/db";
import { allow, tooMany } from "@/server/rate-limit";
import { getCurrentUser } from "@/server/session";
import { exportRows, getWeek } from "@/server/time/timesheets";

export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ ok: false }, { status: 401 });
  if (!(await allow("export", user.id))) return tooMany();
  const url = new URL(req.url);
  const format = url.searchParams.get("format") === "xlsx" ? "xlsx" : "csv";
  const r = await getWeek(user, url.searchParams.get("user"), url.searchParams.get("week"));
  if (!r.ok) return NextResponse.json({ ok: false, error: r.error }, { status: 403 });
  const w = r.week;
  const rows = exportRows(w);
  await prisma.$transaction((tx) =>
    recordEvent(tx, {
      orgId: user.orgId,
      actorId: user.id,
      action: "timesheet.export",
      entityType: "user",
      entityId: w.person.id,
      changes: { weekStart: w.weekStart, format },
      source: "WEB",
    }),
  );
  const base = `timesheet-${w.person.name.replace(/[^\w-]+/g, "-").toLowerCase()}-${w.weekStart}`;
  const headers = {
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  };
  if (format === "xlsx")
    return new NextResponse(new Uint8Array(xlsx(`Week ${w.weekStart}`, rows)), {
      headers: {
        ...headers,
        "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "content-disposition": `attachment; filename="${base}.xlsx"`,
      },
    });
  return new NextResponse(csv(rows), {
    headers: {
      ...headers,
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${base}.csv"`,
    },
  });
}

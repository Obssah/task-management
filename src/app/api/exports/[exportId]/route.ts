/** Download a finished report export (SPEC.md §9): owner only, until it expires. Audited. */
import { NextResponse } from "next/server";
import { isUuid } from "@/server/access";
import { CONTENT_TYPE, downloadExport } from "@/server/kpi/exports";
import { getCurrentUser } from "@/server/session";

export async function GET(_req: Request, { params }: { params: Promise<{ exportId: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ ok: false }, { status: 401 });
  const { exportId } = await params;
  if (!isUuid(exportId)) return NextResponse.json({ ok: false }, { status: 404 });
  const r = await downloadExport(user, exportId);
  if (r.status === 404) return NextResponse.json({ ok: false }, { status: 404 });
  if (r.status === 410)
    return new NextResponse("This download link has expired. Export the report again.", {
      status: 410,
      headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
    });
  const { job } = r;
  return new NextResponse(new Uint8Array(job.data!), {
    headers: {
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "content-type": CONTENT_TYPE[job.format],
      "content-disposition": `attachment; filename="${job.fileName ?? "report"}"`,
    },
  });
}

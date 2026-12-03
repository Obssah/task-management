/** "Download my data" (SPEC.md §6.2): everything recorded about the signed-in person. Audited. */
import { NextResponse } from "next/server";
import { myDataExport } from "@/server/privacy";
import { allow, tooMany } from "@/server/rate-limit";
import { getCurrentUser } from "@/server/session";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ ok: false }, { status: 401 });
  if (!(await allow("export", user.id))) return tooMany();
  const data = await myDataExport(user);
  const day = new Date().toISOString().slice(0, 10);
  return new NextResponse(JSON.stringify(data, null, 2), {
    headers: {
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "content-type": "application/json; charset=utf-8",
      "content-disposition": `attachment; filename="my-data-${day}.json"`,
    },
  });
}

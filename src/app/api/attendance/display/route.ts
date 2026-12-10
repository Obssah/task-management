/**
 * The entrance screen asks for the current code (SPEC.md §15.2). No session: the screen is
 * paired once and sends its own token, which can show codes and nothing else.
 */
import { NextResponse } from "next/server";
import { displayCode } from "@/server/attendance/offices";

export async function GET(req: Request) {
  const auth = req.headers.get("authorization") ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  const code = token ? await displayCode(token) : null;
  // Unknown, revoked and switched-off all look the same.
  if (!code) return NextResponse.json({ ok: false }, { status: 404 });
  return NextResponse.json({ ok: true, ...code }, { headers: { "cache-control": "no-store" } });
}

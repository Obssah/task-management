import { feedIcs } from "@/server/integrations/calendar";

/** Personal due-date feed (SPEC.md §10). The secret link is the credential; unknown → 404. */
export async function GET(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const appUrl = process.env.APP_URL ?? new URL(req.url).origin;
  const body = await feedIcs(token.replace(/\.ics$/, ""), appUrl);
  if (body === null) return new Response("Not found", { status: 404 });
  return new Response(body, {
    headers: {
      "content-type": "text/calendar; charset=utf-8",
      "cache-control": "private, max-age=300",
      "x-robots-tag": "noindex",
      "referrer-policy": "no-referrer",
    },
  });
}

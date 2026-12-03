/** REST API v1 (SPEC.md §10). All logic lives in src/server/api/router.ts. */
import { handleApi } from "@/server/api/router";

export const dynamic = "force-dynamic";

async function handle(req: Request, { params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params;
  let body: unknown = null;
  if (req.method !== "GET" && req.method !== "DELETE") {
    const text = await req.text();
    if (text.length > 1_000_000)
      return Response.json(
        { error: { code: "too_large", message: "Request bodies are limited to 1 MB." } },
        { status: 413 },
      );
    if (text) {
      try {
        body = JSON.parse(text);
      } catch {
        return Response.json(
          { error: { code: "invalid_json", message: "The body isn’t valid JSON." } },
          { status: 400 },
        );
      }
    }
  }
  const url = new URL(req.url);
  const res = await handleApi({
    method: req.method,
    path,
    query: url.searchParams,
    headers: req.headers,
    body,
    appUrl: process.env.APP_URL ?? url.origin,
  });
  return Response.json(res.body, { status: res.status, headers: res.headers });
}

export const GET = handle;
export const POST = handle;
export const PATCH = handle;
export const DELETE = handle;

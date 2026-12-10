/**
 * The photo taken with a punch (SPEC.md §15.3, §15.7): for the person, their reporting manager
 * and Admins. Anyone else, an unknown punch and an expired photo all get 404.
 */
import { punchPhoto } from "@/server/attendance/punch";
import { getCurrentUser } from "@/server/session";

export async function GET(_req: Request, ctx: { params: Promise<{ punchId: string }> }) {
  const user = await getCurrentUser();
  if (!user) return new Response(null, { status: 401 });
  const { punchId } = await ctx.params;
  const data = await punchPhoto(user, punchId);
  if (!data) return new Response(null, { status: 404 });
  return new Response(new Uint8Array(data), {
    headers: {
      "content-type": "image/jpeg",
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
    },
  });
}

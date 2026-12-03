import type { Metadata } from "next";
import Link from "next/link";
import { KeyRound } from "lucide-react";
import { PageHeader } from "@/components/ui/misc";
import { isEnabled } from "@/server/flags";
import { feedStatus } from "@/server/integrations/calendar";
import { listTokens, SCOPES } from "@/server/integrations/tokens";
import { requireUser } from "@/server/session";
import { CalendarFeed } from "./calendar";
import { TokenList } from "./tokens";

export const metadata: Metadata = { title: "Developer settings" };

export default async function Page() {
  const user = await requireUser();
  const apiOn = user.orgRole !== "GUEST" && (await isEnabled(user.orgId, "api"));
  const [tokens, calendar] = await Promise.all([
    apiOn ? listTokens(user) : Promise.resolve([]),
    feedStatus(user),
  ]);
  return (
    <div>
      <PageHeader title="Developer settings" />
      <div className="mx-auto max-w-3xl space-y-10 px-4 py-6 sm:px-6">
        <section aria-labelledby="tokens-h" className="space-y-3">
          <div>
            <h2 id="tokens-h" className="text-base font-semibold">
              Personal API tokens
            </h2>
            <p className="text-fg-muted text-sm">
              Scripts and tools use a token to call the{" "}
              <Link href="/developers" className="text-accent-text underline underline-offset-2">
                REST API
              </Link>{" "}
              as you. A token can never see or do more than you can, and Restricted workspaces stay
              out of reach unless the Super Admin has opened them to the API.
            </p>
          </div>
          {apiOn ? (
            <TokenList
              scopes={Object.entries(SCOPES).map(([key, label]) => ({ key, label }))}
              tokens={tokens.map((t) => ({
                id: t.id,
                name: t.name,
                prefix: t.prefix,
                scopes: t.scopes,
                createdAt: t.createdAt.toISOString(),
                expiresAt: t.expiresAt?.toISOString() ?? null,
                lastUsedAt: t.lastUsedAt?.toISOString() ?? null,
              }))}
            />
          ) : (
            <p className="border-border text-fg-muted flex gap-2 rounded-md border p-3 text-sm">
              <KeyRound className="text-fg-subtle mt-0.5 size-4 shrink-0" aria-hidden />
              {user.orgRole === "GUEST"
                ? "Guests can’t create API tokens."
                : "The API isn’t turned on for your organisation. An Admin can turn it on in Admin → Integrations."}
            </p>
          )}
        </section>

        {calendar.on && (
          <section aria-labelledby="cal-h" className="space-y-3">
            <div>
              <h2 id="cal-h" className="text-base font-semibold">
                Calendar
              </h2>
              <p className="text-fg-muted text-sm">
                See the tasks assigned to you on their due dates in Google Calendar, Outlook or
                Apple Calendar. It updates about once an hour and only ever shows what you can see.
              </p>
            </div>
            <CalendarFeed
              exists={calendar.exists}
              createdAt={calendar.createdAt}
              lastUsedAt={calendar.lastUsedAt}
            />
          </section>
        )}
      </div>
    </div>
  );
}

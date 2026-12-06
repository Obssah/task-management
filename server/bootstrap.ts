/**
 * Creates the organisation and invites its first Super Admin (WORKPLAN L7; docs/operations.md,
 * "First Super Admin"). Run once against the production database, after migrations:
 *
 *   tsx server/bootstrap.ts --org "Company name" --timezone Africa/Addis_Ababa \
 *     --email you@company.com --name "Your Name"
 *
 * Needs DATABASE_URL and APP_URL. Prints a one-time invitation link, valid for 7 days: open it
 * and set the password there.
 */
import { parseArgs } from "node:util";
import { bootstrapOrganisation } from "../src/server/bootstrap";
import { prisma } from "../src/server/db";

const USAGE =
  'Usage: tsx server/bootstrap.ts --org "Company name" --email you@company.com --name "Your Name" [--timezone Africa/Addis_Ababa]';

async function main(): Promise<number> {
  const { values } = parseArgs({
    options: {
      org: { type: "string" },
      timezone: { type: "string", default: "UTC" },
      email: { type: "string" },
      name: { type: "string" },
    },
  });
  if (!values.org || !values.email || !values.name) {
    console.error(USAGE);
    return 2;
  }
  const appUrl = process.env.APP_URL;
  if (!appUrl) {
    console.error("Set APP_URL to the address people open, e.g. https://tasks.example.com.");
    return 2;
  }
  const result = await bootstrapOrganisation({
    orgName: values.org,
    timezone: values.timezone,
    email: values.email,
    name: values.name,
  });
  if (!result.ok) {
    console.error(result.error);
    return 1;
  }
  const link = new URL(`/invite/${result.token}`, appUrl).href;
  console.log(
    [
      `Created "${values.org.trim()}" and invited ${values.email.trim().toLowerCase()} as Super Admin.`,
      "",
      `Open this link to set the password (single use, expires ${result.expiresAt.toISOString()}):`,
      `  ${link}`,
      "",
      "The link is a credential: don't paste it into chat or tickets.",
    ].join("\n"),
  );
  return 0;
}

main()
  .then((code) => (process.exitCode = code))
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());

import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { isUuid } from "@/server/access";
import { getScorecard } from "@/server/kpi/scorecard";
import { requireUser } from "@/server/session";
import { Scorecard } from "./scorecard";

export const metadata: Metadata = { title: "Scorecard" };

/** §9 scorecard: own, a report's, or (Managers, Admins) a member's. Others get a 404. */
export default async function Page({ searchParams }: { searchParams: Promise<{ user?: string }> }) {
  const user = await requireUser();
  const { user: subject } = await searchParams;
  if (subject && !isUuid(subject)) notFound();
  const v = await getScorecard(user, subject ?? null);
  if (!v) notFound();
  return <Scorecard v={v} />;
}

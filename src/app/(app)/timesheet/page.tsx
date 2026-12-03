import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireUser } from "@/server/session";
import { getWeek } from "@/server/time/timesheets";
import { Timesheet } from "./timesheet";

export const metadata: Metadata = { title: "Timesheet" };

/** §5.6 weekly timesheet: own, a direct report's (reporting manager) or anyone's (Admins). */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ user?: string; week?: string }>;
}) {
  const user = await requireUser();
  const sp = await searchParams;
  const r = await getWeek(user, sp.user ?? null, sp.week ?? null);
  if (!r.ok) notFound();
  return <Timesheet week={r.week} viewerId={user.id} />;
}

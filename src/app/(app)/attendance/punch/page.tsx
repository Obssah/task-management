import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { PunchScreen } from "@/components/attendance/punch-screen";
import { buttonVariants } from "@/components/ui/button";
import { myAttendance } from "@/server/attendance/me";
import { requireUser } from "@/server/session";

export const metadata: Metadata = { title: "Clock in or out" };

function Stop({
  title,
  children,
  action,
}: {
  title: string;
  children: ReactNode;
  action: ReactNode;
}) {
  return (
    <div className="mx-auto max-w-md space-y-4 px-4 py-10">
      <h1 className="text-xl font-semibold">{title}</h1>
      <p className="text-fg-muted text-base">{children}</p>
      {action}
    </div>
  );
}

const big = `${buttonVariants({ variant: "primary" })} h-11 w-full text-base`;

/**
 * §15.2 the page the entrance code opens: `o` is the office and `c` the code of the moment.
 * `field=1` is a punch away from the office under a field permit (§15.4).
 */
export default async function PunchPage({
  searchParams,
}: {
  searchParams: Promise<{ o?: string; c?: string; field?: string }>;
}) {
  const user = await requireUser();
  const mine = await myAttendance(user);
  if (!mine.ok) notFound();
  const { me } = mine;
  const { o, c, field: f } = await searchParams;
  const field = f === "1";
  const home = (
    <Link href="/attendance" className={big}>
      Go to my attendance
    </Link>
  );

  if (!me.noticeAccepted || !me.active)
    return (
      <Stop
        title={me.pending ? "Your phone is waiting for approval" : "Register your phone first"}
        action={
          me.pending ? (
            home
          ) : (
            <Link href="/attendance/phone" className={big}>
              Register my phone
            </Link>
          )
        }
      >
        {me.pending
          ? "Ask your manager to approve it, then scan the entrance code again. If you need to clock in now, your manager can record it for you."
          : "You clock in with one phone that your manager has approved. Register it, then scan the entrance code again."}
      </Stop>
    );
  if (me.today.next.length === 0)
    return (
      <Stop title="You’re done for today" action={home}>
        Today’s attendance is closed. If something is wrong, ask for a correction.
      </Stop>
    );
  if (field && !me.fieldToday)
    return (
      <Stop title="No field permit for today" action={home}>
        Ask your manager for a field permit, or scan the code at the office entrance.
      </Stop>
    );
  if (!field && (typeof o !== "string" || typeof c !== "string"))
    return (
      <Stop title="Scan the code at the entrance" action={home}>
        Point your phone’s camera at the screen by the office entrance and open the link it shows.
      </Stop>
    );
  return (
    <PunchScreen
      next={me.today.next}
      timezone={me.timezone}
      place={field ? { field: true } : { field: false, officeId: String(o), code: String(c) }}
    />
  );
}

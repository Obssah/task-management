import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PhoneSetup } from "@/components/attendance/phone-setup";
import { AttendanceTabs } from "@/components/attendance/tabs";
import { PageHeader } from "@/components/ui/misc";
import { myAttendance } from "@/server/attendance/me";
import { requireUser } from "@/server/session";

export const metadata: Metadata = { title: "Attendance phone" };

/** §15.3, §15.9: accept the notice, then register the phone used for every punch. */
export default async function AttendancePhonePage() {
  const user = await requireUser();
  const mine = await myAttendance(user);
  if (!mine.ok) notFound();
  const { noticeAccepted, photoDays, active, pending } = mine.me;
  return (
    <div>
      <PageHeader title="Attendance phone" />
      <AttendanceTabs current="phone" manages={false} />
      <PhoneSetup
        noticeAccepted={noticeAccepted}
        photoDays={photoDays}
        active={active}
        pending={pending}
      />
    </div>
  );
}

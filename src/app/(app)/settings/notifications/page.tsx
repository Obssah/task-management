import type { Metadata } from "next";
import { PageHeader } from "@/components/ui/misc";
import { getMySettings, getOrgDefaults } from "@/server/notifications/settings";
import { vapidPublicKey } from "@/server/notifications/push";
import { requireUser } from "@/server/session";
import { NotificationSettingsForm, OrgDefaultsForm } from "./forms";

export const metadata: Metadata = { title: "Notification settings" };

export default async function Page() {
  const user = await requireUser();
  const isAdmin = user.orgRole === "ADMIN" || user.orgRole === "SUPER_ADMIN";
  const [mine, org] = await Promise.all([
    getMySettings(user),
    isAdmin ? getOrgDefaults(user) : Promise.resolve(null),
  ]);
  return (
    <div>
      <PageHeader title="Notification settings" />
      <div className="mx-auto max-w-3xl space-y-10 px-4 py-6 sm:px-6">
        <NotificationSettingsForm
          initial={mine}
          vapidKey={vapidPublicKey()}
          timeZone={user.timezone}
        />
        {org && <OrgDefaultsForm initial={org} />}
      </div>
    </div>
  );
}

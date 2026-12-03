import type { Metadata } from "next";
import { listInbox, unreadCount } from "@/server/notifications/inbox";
import { vapidPublicKey } from "@/server/notifications/push";
import { requireUser } from "@/server/session";
import { InboxView } from "./inbox-view";

export const metadata: Metadata = { title: "Inbox" };

export default async function Page() {
  const user = await requireUser();
  const [items, unread] = await Promise.all([listInbox(user), unreadCount(user)]);
  return <InboxView initial={items} initialUnread={unread} vapidKey={vapidPublicKey()} />;
}

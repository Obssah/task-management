import type { Metadata } from "next";
import { EntranceScreen } from "@/components/attendance/entrance-screen";

export const metadata: Metadata = {
  title: "Entrance screen",
  robots: { index: false, follow: false },
  // The address holds this screen's key: never send it to another site.
  referrer: "no-referrer",
};

/** §15.2 the screen at the office entrance, opened with the one-time pairing link. */
export default async function DisplayPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <EntranceScreen token={token} />;
}

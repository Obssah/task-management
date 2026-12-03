import type { Metadata } from "next";
import { listAttention } from "@/server/attention";
import { requireUser } from "@/server/session";
import { Attention } from "./attention";

export const metadata: Metadata = { title: "Needs attention" };

export default async function Page() {
  const user = await requireUser();
  return <Attention data={await listAttention(user)} />;
}

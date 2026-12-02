import type { Metadata } from "next";
import { listTrash } from "@/server/queries";
import { requireUser } from "@/server/session";
import { TrashList } from "./trash-list";

export const metadata: Metadata = { title: "Trash" };

export default async function TrashPage() {
  const user = await requireUser();
  const items = await listTrash(user);
  return <TrashList items={items} />;
}

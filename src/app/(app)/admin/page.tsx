import type { Metadata } from "next";
import { Admin } from "./admin";

export const metadata: Metadata = { title: "Admin settings" };

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ section?: string }>;
}) {
  const { section } = await searchParams;
  return <Admin section={section === "users" ? "users" : "tracking"} />;
}

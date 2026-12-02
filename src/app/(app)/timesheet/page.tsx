import type { Metadata } from "next";
import { Timesheet } from "./timesheet";

export const metadata: Metadata = { title: "Timesheet" };

export default function Page() {
  return <Timesheet />;
}

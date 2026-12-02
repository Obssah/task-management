import type { Metadata } from "next";
import { Attention } from "./attention";

export const metadata: Metadata = { title: "Needs attention" };

export default function Page() {
  return <Attention />;
}

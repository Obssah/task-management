import { headers } from "next/headers";
import { recordEvent, type AuditEvent } from "./audit";
import { prisma } from "./db";

/** Audit an action taken by a signed-in user from the web app, with IP and device (§6.3). */
export async function auditWeb(e: Omit<AuditEvent, "source" | "ip" | "userAgent">) {
  const h = await headers();
  await prisma.$transaction((tx) =>
    recordEvent(tx, {
      ...e,
      source: "WEB",
      ip: h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null,
      userAgent: h.get("user-agent"),
    }),
  );
}

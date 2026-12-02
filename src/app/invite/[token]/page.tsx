import type { Metadata } from "next";
import Link from "next/link";
import { AuthCard } from "@/components/auth/auth-card";
import { findOpenInvitation } from "@/server/invitations";
import { AcceptForm } from "./accept-form";

export const metadata: Metadata = { title: "Accept invitation" };

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const invitation = await findOpenInvitation(token);
  if (!invitation) {
    return (
      <AuthCard
        title="This invitation doesn’t work"
        subtitle="It may have expired, been used already, or been withdrawn."
      >
        <p className="text-fg-muted text-sm">
          Ask the person who invited you to send a new one, or{" "}
          <Link href="/sign-in" className="text-accent-text underline">
            sign in
          </Link>{" "}
          if you already have an account.
        </p>
      </AuthCard>
    );
  }
  return (
    <AuthCard
      title={`Join ${invitation.org.name}`}
      subtitle={`You were invited as ${invitation.email}. Set a password to finish.`}
    >
      <AcceptForm token={token} name={invitation.name} />
    </AuthCard>
  );
}

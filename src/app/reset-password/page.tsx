import type { Metadata } from "next";
import Link from "next/link";
import { AuthCard } from "@/components/auth/auth-card";
import { ResetForm } from "./reset-form";

export const metadata: Metadata = { title: "Choose a new password" };

export default async function ResetPassword({
  searchParams,
}: {
  searchParams: Promise<{ token?: string; error?: string }>;
}) {
  const { token, error } = await searchParams;
  if (!token || error) {
    return (
      <AuthCard
        title="This link doesn’t work"
        subtitle="Reset links expire after an hour and work once."
      >
        <Link href="/forgot-password" className="text-accent-text text-sm hover:underline">
          Send a new link
        </Link>
      </AuthCard>
    );
  }
  return (
    <AuthCard title="Choose a new password" subtitle="You’ll be signed out everywhere else.">
      <ResetForm token={token} />
    </AuthCard>
  );
}

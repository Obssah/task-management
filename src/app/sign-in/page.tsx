import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AuthCard } from "@/components/auth/auth-card";
import { safeNext } from "@/lib/safe-next";
import { enabledSsoProviders } from "@/server/auth";
import { getCurrentUser } from "@/server/session";
import { SignInForm } from "./sign-in-form";

export const metadata: Metadata = { title: "Sign in" };

const SSO_ERRORS: Record<string, string> = {
  sso: "We couldn’t sign you in with that account. This workspace is invite-only, so ask an admin to invite your email address.",
};

export default async function SignIn({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; error?: string }>;
}) {
  const { next, error } = await searchParams;
  const target = safeNext(next);
  if (await getCurrentUser()) redirect(target);
  return (
    <AuthCard title="Sign in to [COMPANY]" subtitle="Access is by invitation only.">
      <SignInForm
        next={target}
        providers={enabledSsoProviders}
        initialError={error ? (SSO_ERRORS[error] ?? SSO_ERRORS.sso!) : null}
      />
    </AuthCard>
  );
}

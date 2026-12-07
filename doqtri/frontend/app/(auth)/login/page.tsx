import { LoginForm } from "@/components/auth/login-form";
import { AuthPage } from "@/components/auth/auth-card";
import { safeNextPath } from "@/lib/email-auth";
import { legalPagesLive } from "@/lib/legal";
import { sep45Config } from "@/lib/stellar/sep45";

export const metadata = { title: "Sign in · Doqtri" };

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const { error, next } = await searchParams;
  // Passkey sign-in is offered while SEP-45 is configured (DOQ-66); the endpoint itself also checks the ledger.
  const sep45 = sep45Config();
  return (
    <AuthPage>
      <LoginForm
        legalLive={legalPagesLive()}
        passkey={sep45.ok ? { contractId: sep45.config.contractId, signingKey: sep45.config.keypair.publicKey() } : undefined}
        next={safeNextPath(typeof next === "string" ? next : null)}
        notice={
          error === "link"
            ? "That link is invalid or has expired. Sign in, or request a new one."
            : undefined
        }
      />
    </AuthPage>
  );
}

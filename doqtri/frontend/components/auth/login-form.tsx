import { AuthCard, AuthSwitch } from "@/components/auth/auth-card";
import { signInDescription, withNext } from "@/lib/email-auth";
import { EmailAuthForm } from "@/components/auth/email-auth-form";
import { PasskeySignInButton } from "@/components/auth/passkey-sign-in-button";
import { WalletOption } from "@/components/auth/wallet-option";
import { SignUpNotice } from "@/components/legal/legal-links";
import type { PasskeySignInConfig } from "@/lib/passkey-sign-in";

/**
 * /login: email + password first, the wallet as a quieter second option.
 * `passkey` is set only while SEP-45 is configured (DOQ-66); without it the page is as before.
 */
export function LoginForm({
  notice,
  next,
  legalLive,
  passkey,
}: {
  notice?: string;
  next: string;
  legalLive: boolean;
  passkey?: PasskeySignInConfig;
}) {
  return (
    <AuthCard title="Welcome back" description={signInDescription(next)}>
      {notice ? (
        <p role="alert" className="glass rounded-xl px-3 py-2.5 text-[12px] before:mr-2 before:inline-block before:size-1.5 before:rounded-full before:bg-warning before:align-middle">
          {notice}
        </p>
      ) : null}
      <EmailAuthForm mode="sign-in" next={next} />
      <WalletOption next={next} />
      {passkey ? <PasskeySignInButton config={passkey} next={next} /> : null}
      {/* The wallet button also creates an account, the first time a wallet connects. */}
      {legalLive && <SignUpNotice className="mt-1" />}
      <AuthSwitch prompt="New to Doqtri?" href={withNext("/signup", next)} label="Create an account" />
    </AuthCard>
  );
}

import Link from "next/link";
import { AuthCard, AuthPage } from "@/components/auth/auth-card";
import { ResetPasswordForm } from "@/components/auth/password-reset-forms";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata = { title: "Choose a new password · Doqtri" };

/**
 * Reached signed in, through the emailed link and /auth/confirm (proxy.ts).
 * Without a session (an expired or used link, or opened directly) there is
 * no account to set a password on, so it points to a new link instead.
 */
export default async function ResetPasswordPage() {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return (
      <AuthPage>
        <AuthCard title="Reset link expired" description="This reset link expired or was already used.">
          <p data-testid="reset-expired" className="text-muted-foreground text-[13px]">
            <Link href="/forgot-password" className="text-foreground underline-offset-2 hover:underline">
              Send a new reset link
            </Link>
          </p>
        </AuthCard>
      </AuthPage>
    );
  }

  return (
    <AuthPage>
      <AuthCard title="Choose a new password" description="You're signed in from the reset link. Set a new password to finish.">
        <ResetPasswordForm />
      </AuthCard>
    </AuthPage>
  );
}

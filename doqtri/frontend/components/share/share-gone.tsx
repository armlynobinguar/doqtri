import Link from "next/link";
import { AuthCard, AuthPage } from "@/components/auth/auth-card";
import { buttonVariants } from "@/components/ui/button";

/** A /m/<token> link that is unknown, expired or revoked (DOQ-73). */
export function ShareGone() {
  return (
    <AuthPage>
      <AuthCard
        title="This link expired or was revoked"
        description="Ask the person who shared this mindmap for a new link, or sign up to make your own."
      >
        <Link href="/signup" className={buttonVariants()}>
          Sign up
        </Link>
      </AuthCard>
    </AuthPage>
  );
}

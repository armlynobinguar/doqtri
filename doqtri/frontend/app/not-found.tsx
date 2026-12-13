import Link from "next/link";
import { headers } from "next/headers";
import { AuthCard, AuthPage } from "@/components/auth/auth-card";
import { ShareGone } from "@/components/share/share-gone";
import { buttonVariants } from "@/components/ui/button";
import { SHARE_GONE_HEADER } from "@/lib/mindmap-share";

export const metadata = { title: "Page not found · Doqtri" };

export default async function NotFound() {
  // proxy.ts rewrote a dead /m/<token> link here.
  if ((await headers()).has(SHARE_GONE_HEADER)) return <ShareGone />;
  return (
    <AuthPage>
      <AuthCard title="Page not found" description="There's nothing at this address. Check the link, or go back to your vault.">
        <Link href="/vault" className={buttonVariants()}>
          Open your vault
        </Link>
        <Link href="/" className={buttonVariants({ variant: "outline" })}>
          Home
        </Link>
      </AuthCard>
    </AuthPage>
  );
}

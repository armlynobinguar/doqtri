"use client";

import Link from "next/link";
import { useEffect } from "react";
import { AuthCard, AuthPage } from "@/components/auth/auth-card";
import { Button, buttonVariants } from "@/components/ui/button";

// Also takes a failure in app/vault/layout.tsx, where the vault shell itself
// could not load, so there is no ribbon or explorer to keep.
export default function RootError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => console.error(error), [error]);
  return (
    <AuthPage>
      <AuthCard title="Something went wrong" description="This page didn't load. Try again, or go home.">
        <Button onClick={retry}>Try again</Button>
        <Link href="/vault" className={buttonVariants({ variant: "outline" })}>
          Open your vault
        </Link>
        <Link href="/" className={buttonVariants({ variant: "ghost" })}>
          Home
        </Link>
      </AuthCard>
    </AuthPage>
  );
}

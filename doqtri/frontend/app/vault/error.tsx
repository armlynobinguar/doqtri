"use client";

import Link from "next/link";
import { useEffect } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { VaultNotice } from "@/components/vault/vault-notice";

// A page inside the vault failed: the shell stays. A failure in the vault
// layout itself has no shell to show, so app/error.tsx takes it.
export default function VaultError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => console.error(error), [error]);
  return (
    <VaultNotice title="This page didn't load" description="Something went wrong on our side. Try again, or open a note from the list.">
      {/* retry() refetches the server render; reset() alone would replay the failed one. */}
      <Button onClick={retry}>Try again</Button>
      <Link href="/vault" className={buttonVariants({ variant: "outline" })}>
        Back to vault
      </Link>
    </VaultNotice>
  );
}

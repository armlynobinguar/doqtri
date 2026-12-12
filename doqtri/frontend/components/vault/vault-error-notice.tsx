"use client";

import Link from "next/link";
import { Button, buttonVariants } from "@/components/ui/button";
import { VaultNotice } from "@/components/vault/vault-notice";

/** A failure inside the vault shell (DOQ-73): Try again, or back to the vault. */
export function VaultErrorNotice({ onRetry }: { onRetry: () => void }) {
  return (
    <VaultNotice title="This page didn't load" description="Something went wrong on our side. Try again, or open a note from the list.">
      <Button onClick={onRetry}>Try again</Button>
      <Link href="/vault" className={buttonVariants({ variant: "outline" })}>
        Back to vault
      </Link>
    </VaultNotice>
  );
}

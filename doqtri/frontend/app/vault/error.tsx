"use client";

import { useEffect } from "react";
import { VaultErrorNotice } from "@/components/vault/vault-error-notice";

// A page inside the vault failed: the shell stays. A failure in the vault
// layout itself has no shell to show, so app/error.tsx takes it.
export default function VaultError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => console.error(error), [error]);
  // retry() refetches the server render; reset() alone would replay the failed one.
  return <VaultErrorNotice onRetry={retry} />;
}
